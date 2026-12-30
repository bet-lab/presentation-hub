#!/usr/bin/env node
// 머지된 새 판을 허브 서비스에 저절로 올린다. 이 파일에는 기기의 경로·호스트 이름·포트를 적지 않는다.
//
//   node ops/macos/auto-update.mjs on          5분마다 도는 LaunchAgent 를 건다
//   node ops/macos/auto-update.mjs off         걷는다. 허브 서비스는 그대로 둔다
//   node ops/macos/auto-update.mjs run         한 번 돈다(LaunchAgent 가 부른다)
//   node ops/macos/auto-update.mjs run --now   한 번 돈다. 허브 화면이 열려 있어도 기다리지 않는다
//
// 한 회차가 하는 일: 원격 main 을 가져온다 → CI 를 통과한 가장 새 커밋을 고른다 → 이 체크아웃으로 띄운 허브를 아무도 쓰지 않으면
// 따로 둔 작업 폴더에서 그 커밋을 빌드한다 → 아직도 쓰지 않으면 체크아웃을 옮기고 빌드를 바꿔 끼운 뒤 서비스마다 install.sh 로 다시
// 띄운다. 빌드하는 동안 도는 허브의 파일은 건드리지 않는다. 바꿔 끼우기 전에 할 일을 state.json 에 적고 앞 빌드를 남겨, 실패하거나
// 도중에 끊기면 앞 판으로 되돌린다. 서비스의 이름·내용 폴더·동기화·훅 진단값은 이미 설치된 정의에서 읽어 그대로 다시 준다.
import { execFileSync, spawn } from 'node:child_process';
import {
	existsSync, linkSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync
} from 'node:fs';
import { homedir, uptime, userInfo } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { forgetUpdate, recordUpdate } from '../shared/update-status.mjs';

const LABEL = 'dev.presentation-hub-update';
const SERVICE = /^dev\.presentation-hub\.([a-z0-9][a-z0-9-]*)\.plist$/;
const EVERY_SECONDS = 300;
/** CI 의 필수 판정. 모두 성공한 커밋만 올린다 */
const CHECKS = ['check', 'e2e-chrome'];
/** 한 회차에 판정을 물을 새 커밋의 수. 새것부터 본다 */
const CANDIDATES = 10;
/** 마지막 요청 뒤로 이만큼 조용해야 비었다고 본다. 허브 화면은 보이는 동안 15초마다 묻는다 */
const QUIET_SECONDS = 10 * 60;
/** 발표 화면은 연 뒤로 서버에 상태를 묻지 않는다. 연 지 이만큼 지나야 끝난 것으로 본다 */
const TALK_SECONDS = 4 * 60 * 60;
/** 이 시(기기의 시간)에는 화면이 열려 있어도 밀린 것을 올린다. 답하는 중인 요청(저장)은 이때도 기다린다 */
const NIGHT_HOUR = 4;
/** 올리지 못한 판을 다시 해 보기까지 */
const RETRY_MS = 60 * 60_000;
const BUILD_MS = 20 * 60_000;
const INSTALL_MS = 5 * 60_000;
/** 미리 빌드할 때 받아 둔 의존성을 체크아웃에 맞추는 시간. 보통은 몇 초다 */
const PACKAGES_MS = 3 * 60_000;

const script = realpathSync(fileURLToPath(import.meta.url));
const checkout = realpathSync(join(dirname(script), '../..'));
const agents = join(homedir(), 'Library/LaunchAgents');
const support = join(homedir(), 'Library/Application Support/presentation-hub');
const definition = join(agents, LABEL + '.plist');
const logFile = join(homedir(), 'Library/Logs/presentation-hub/auto-update.log');
const own = join(support, '.auto-update');
const stateFile = join(own, 'state.json');
/** 새 판을 미리 빌드하는 작업 폴더 */
const stage = join(homedir(), 'Library/Caches/presentation-hub-update/next');

// 훅 진단값은 서비스 정의에서 읽어 install.sh 에만 준다. 빌드와 다른 명령에는 넘기지 않는다
delete process.env.HUB_WRITER_HOOK_PROOF;

/** 사람이 알아야 하는 까닭. 글을 그대로 알린다 */
class Held extends Error {}

/**
 * 이 회차의 결과. 단계마다 그 단계에서 멈추면 남길 것을 먼저 적는다. 회차가 끝날 때 서비스마다 데이터 폴더에 적어 허브의 화면이 읽게 한다.
 * null 이면 앞 기록을 그대로 둔다
 */
let outcome = null;
const mark = (result, reason = null, target = outcome?.target ?? null) => { outcome = { result, reason, target }; };

/** 쓰는 중이거나 쓰는지 알 수 없어 이번 회차를 넘긴다 */
const putOff = (short, { reason, text }) => {
	mark('waiting', reason);
	say(`${short} 을 미룬다: ${text}`);
};
const say = (text) => console.log(`${new Date().toISOString()} ${text}`);
const firstLine = (error) => String(error.stderr || error.message).trim().split('\n')[0];
const run = (command, args, options = {}) =>
	execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000, ...options }).trim();
// 사람의 커밋에 거는 훅은 갱신과 관계가 없다
const git = (...args) =>
	run('git', ['-C', checkout, '-c', 'core.hooksPath=/dev/null', ...args], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
const succeeds = (action) => {
	try {
		action();
		return true;
	} catch {
		return false;
	}
};
/** 바꿔 끼울 빌드와 앞 빌드. 이름만 바꿔 옮기도록 체크아웃과 같은 볼륨인 Git 폴더에 둔다. 복사하다 끊긴 빌드를 온전한 것으로 보지 않는다 */
const build = join(checkout, 'build');
const kept = (name) => join(git('rev-parse', '--absolute-git-dir'), 'hub-auto-update-' + name);
const onMain = () => git('rev-parse', '--abbrev-ref', 'HEAD') === 'main';

/**
 * installed 는 서비스마다 도는 판(모르면 null), failed 는 올리지 못한 판, told 는 이미 알린 까닭, ready 는 미리 빌드해 둔 판이다.
 * group 은 지금 띄운 명령의 프로세스 묶음이고, switching 은 바꿔 끼우는 중인 일이다. 회차가 끊기면 다음 회차가 이 둘을 보고 남은 명령이
 * 끝나기를 기다렸다가 앞 판으로 되돌린다. 서비스 정의도 들어 있으므로 이 파일은 주인만 읽는다
 */
function readState() {
	const empty = { installed: {}, failed: null, told: null, ready: null, group: null, switching: null };
	return existsSync(stateFile) ? { ...empty, ...JSON.parse(readFileSync(stateFile, 'utf8')) } : empty;
}

function writeState(state) {
	writeFileSync(stateFile + '.tmp', JSON.stringify(state) + '\n', { mode: 0o600 });
	renameSync(stateFile + '.tmp', stateFile);
}

/** 같은 까닭은 풀릴 때까지 한 번만 알린다 */
function tell(state, message) {
	say(message);
	if (state.told === message) return;
	succeeds(() => run('osascript', ['-e', 'on run argv', '-e', 'display notification (item 1 of argv) with title "발표 허브 자동 갱신"', '-e', 'end run', message]));
	state.told = message;
}

/** 그 프로세스가 있는지. 음수면 그 번호의 프로세스 묶음에 남은 것이 있는지 본다 */
const alive = (pid) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return error.code === 'EPERM';
	}
};

/** 묶음에 남은 것을 끝내고 사라질 때까지 본다. install.sh 가 잠금을 풀 틈을 먼저 준다 */
async function endGroup(pid) {
	for (const signal of ['SIGTERM', 'SIGKILL']) {
		if (alive(-pid)) succeeds(() => process.kill(-pid, signal));
		for (let turn = 0; turn < 50 && alive(-pid); turn += 1) await sleep(200);
	}
}

/**
 * 오래 걸리는 명령을 제 프로세스 묶음으로 돌린다. 끝나거나 시간을 넘기면 빌더 같은 자식까지 모두 끝난 것을 보고 돌아온다. 남은 자식이
 * 되돌리기와 같은 파일을 쓰지 않게 한다. 출력은 로그로 간다
 */
async function runLong(state, command, args, { limit, label = command, ...options }) {
	const child = spawn(command, args, { stdio: ['ignore', 'inherit', 'inherit'], ...options, detached: true });
	const ended = new Promise((done, failed) => {
		child.once('error', failed);
		child.once('exit', (code, signal) => (code === 0 ? done() : failed(new Error(`${label} 이 실패했다(${code ?? signal})`))));
	});
	if (child.pid === undefined) return ended;
	let ending;
	const timer = setTimeout(() => { ending = endGroup(child.pid); }, limit);
	try {
		state.group = { pid: child.pid, at: Date.now() };
		writeState(state);
		await ended;
	} finally {
		clearTimeout(timer);
		await (ending ?? endGroup(child.pid));
		if (!alive(-child.pid)) state.group = null;
		writeState(state);
	}
}

/** 앞 회차가 띄운 명령이 아직 도는지. 시간 제한을 넘겼으면 끝낸다. 재부팅하기 전의 번호는 다른 프로그램의 것이다 */
async function stillRunning(state) {
	const { pid, at } = state.group ?? {};
	if (pid !== undefined && at > Date.now() - uptime() * 1000 && alive(-pid)) {
		if (Date.now() - at < BUILD_MS) return true;
		await endGroup(pid);
		if (alive(-pid)) return true;
	}
	state.group = null;
	return false;
}

/** 이 체크아웃으로 띄운 서비스. 다른 체크아웃을 가리키는 PoC 는 건드리지 않는다 */
function services() {
	return readdirSync(agents).flatMap((file) => {
		const name = SERVICE.exec(file)?.[1];
		if (name === undefined) return [];
		const record = join(support, name, 'service.json');
		if (!existsSync(record)) return [];
		const plist = JSON.parse(run('plutil', ['-convert', 'json', '-o', '-', join(agents, file)]));
		if (!existsSync(plist.WorkingDirectory) || realpathSync(plist.WorkingDirectory) !== checkout) return [];
		return [{ name, env: plist.EnvironmentVariables, httpsPort: JSON.parse(readFileSync(record, 'utf8')).httpsPort }];
	});
}

/** 허브의 답이면 그 값을, 다른 프로그램의 답이나 오류면 null 을 낸다 */
async function activityOf(response) {
	const report = response.ok ? await response.json().catch(() => null) : null;
	return ['answering', 'writing', 'watching', 'idleSeconds'].every((key) => typeof report?.[key] === 'number') ? report : null;
}

/**
 * 쓰는 중이면 그 까닭을, 비었으면 null 을 낸다. 답을 알아보지 못하면 쓰는 중으로 본다.
 * force 면 열린 화면은 보지 않고 답하는 중인 요청과 끝나지 않은 쓰기만 본다
 */
async function inUse({ name, env }, force) {
	const used = (text) => ({ reason: 'in-use', text });
	const unknown = (text) => ({ reason: 'no-answer', text });
	for (let turn = 0; ; turn += 1) {
		let response;
		try {
			response = await fetch(`http://127.0.0.1:${env.PORT}/activity.json`, { signal: AbortSignal.timeout(10_000) });
		} catch (error) {
			// 서버가 꺼져 있으면 끊길 화면도 저장도 없다
			return error.cause?.code === 'ECONNREFUSED' ? null : unknown(`${name} 이 답하지 않는다`);
		}
		// 이 물음이 생기기 전의 판은 404 로 답한다
		if (force && response.status === 404) return null;
		const report = await activityOf(response);
		if (report === null) return unknown(`${name} 을 쓰는지 알 수 없다`);
		if (report.answering + report.writing > 0) {
			// 화면이 상태를 묻는 짧은 요청이면 곧 끝난다
			if (turn === 10) return used(`${name} 이 요청에 답하거나 저장하는 중이다`);
			await sleep(500);
			continue;
		}
		if (force) return null;
		if (report.watching > 0) return used(`${name} 의 화면이 열려 있다`);
		if (report.idleSeconds < QUIET_SECONDS) return used(`${name} 을 ${report.idleSeconds}초 전에 썼다`);
		if (report.talkSeconds !== null && report.talkSeconds < TALK_SECONDS) return used(`${name} 에서 ${Math.floor(report.talkSeconds / 60)}분 전에 발표 화면을 열었다`);
		return null;
	}
}

/** 한 체크아웃의 빌드를 함께 쓰므로 하나라도 쓰는 중이면 모두 미룬다 */
async function anyInUse(all, now) {
	const force = now || new Date().getHours() === NIGHT_HOUR;
	for (const service of all) {
		const reason = await inUse(service, force);
		if (reason !== null) return reason;
	}
	return null;
}

/**
 * 필요한 판정의 상태. 모두 성공했으면 passed, 하나라도 다르게 끝났으면 failed, 나머지는 아직 끝나지 않은 pending 이다. 다시 돌린 잡은
 * GitHub 가 마지막 것만 준다
 */
function verdict(commit) {
	const lines = run('gh', ['api', `repos/{owner}/{repo}/commits/${commit}/check-runs?per_page=100`, '--jq',
		'.check_runs[] | select(.app.slug == "github-actions") | .name + " " + (.conclusion // "-")'], { cwd: checkout }).split('\n');
	const results = CHECKS.flatMap((name) => {
		const own = lines.filter((line) => line.startsWith(name + ' ')).map((line) => line.slice(name.length + 1));
		return own.length > 0 ? own : ['-'];
	});
	if (results.every((result) => result === 'success')) return 'passed';
	return results.some((result) => result !== 'success' && result !== '-') ? 'failed' : 'pending';
}

// 서비스 잠금은 shared/common.sh 의 take_lock 과 같은 것이다. 잡은 프로세스의 pid 를 가리키는 링크라, 강제로 끝난 것이 남긴 잠금은 다음에
// 도는 쪽이 알아보고 거둔다
const lockOf = (name) => join(support, name, '.lock');
const ownerOf = (file) => {
	try {
		return readlinkSync(file);
	} catch {
		return null;
	}
};
/** 그 pid 가 아직 도는 설치·걷기·갱신인지. 다른 프로그램이 이어받은 번호는 아니다. 무엇인지 읽지 못하면 도는 것으로 본다 */
function holding(owner) {
	if (!alive(Number(owner))) return false;
	try {
		return /install\.sh|update\.sh|auto-update\.mjs/.test(run('ps', ['-o', 'args=', '-p', owner]));
	} catch {
		return true;
	}
}
function hold(name) {
	const file = lockOf(name);
	const owner = ownerOf(file);
	if (owner === String(process.pid)) return true;
	if (owner !== null && !holding(owner)) {
		// 함께 치우던 설치가 새로 잡은 잠금까지 지우지 않게, 옮긴 것이 본 그것인지 다시 본다
		const moved = `${file}.${process.pid}`;
		if (succeeds(() => renameSync(file, moved))) {
			if (ownerOf(moved) === owner) rmSync(moved, { force: true });
			else renameSync(moved, file);
		}
	}
	return succeeds(() => symlinkSync(String(process.pid), file));
}
const release = (name) => {
	if (ownerOf(lockOf(name)) === String(process.pid)) rmSync(lockOf(name), { force: true });
};

function installArgs({ name, env, httpsPort }) {
	const args = ['--name', name, '--port', env.PORT, '--https-port', String(httpsPort), '--checkout', checkout, '--content', env.PRESENTATION_CONTENT];
	if (env.HUB_SYNC_REMOTE) args.push('--sync-remote', env.HUB_SYNC_REMOTE);
	if (env.HUB_MEDIA_STORE) args.push('--media-store', env.HUB_MEDIA_STORE);
	return [...args, '--built'];
}

/** 잠금($1)이 아직 띄운 쪽의 것이면 제 pid 로 바꾼 뒤, 그 pid 그대로 나머지 인자의 명령이 된다 */
const WITH_LOCK = '[ "$(readlink "$1")" = "$PPID" ] && ln -s "$$" "$1.$$" && mv -f "$1.$$" "$1" && shift && HUB_LOCK_OWNER=$$ exec "$@"';
const INTRUDED = '다른 설치가 끼어들었다';

/**
 * 이미 바꿔 끼운 빌드로 서비스를 다시 띄운다. 도는 동안에는 이 회차가 쥔 잠금을 install.sh 가 쥔다. 회차만 강제로 끝나도 남은 설치가
 * 끝날 때까지 손으로 돌린 설치와 걷기가 들어오지 못한다
 */
async function install(service, state) {
	const proof = service.env.HUB_WRITER_HOOK_PROOF ? { HUB_WRITER_HOOK_PROOF: service.env.HUB_WRITER_HOOK_PROOF } : {};
	if (!hold(service.name)) throw new Error(INTRUDED);
	await runLong(state, '/bin/sh', ['-c', WITH_LOCK, 'sh', lockOf(service.name), join(checkout, 'ops/macos/install.sh'), ...installArgs(service)], {
		env: { ...process.env, ...proof }, limit: INSTALL_MS, label: 'install.sh'
	}).finally(() => {
		// 끝난 설치가 남긴 잠금을 되찾는다. 끝내지 못한 설치에는 그대로 둔다
		if (state.group === null && !hold(service.name)) throw new Error(INTRUDED);
	});
}

// CI 를 적지 않으면 pnpm 이 의존성 폴더를 새로 깔지 물으려다 멈춘다. 체크아웃에는 미리 빌드할 때 받아 둔 것을 쓴다
const installPackages = (state, cwd, limit) =>
	runLong(state, 'pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], { cwd, env: { ...process.env, CI: 'true' }, limit });

function clearStage() {
	succeeds(() => git('worktree', 'remove', '--force', '--force', stage));
	rmSync(stage, { recursive: true, force: true });
	git('worktree', 'prune');
}

/** 새 판을 작업 폴더에서 빌드해 둔다. 미뤄지면 다음 회차가 그대로 쓴다 */
async function prepare(goal, state) {
	if (state.ready === goal && existsSync(join(stage, 'build/index.js'))) return;
	state.ready = null;
	writeState(state);
	clearStage();
	mkdirSync(dirname(stage), { recursive: true });
	git('worktree', 'add', '--quiet', '--detach', stage, goal);
	await installPackages(state, stage, BUILD_MS);
	await runLong(state, 'pnpm', ['build'], { cwd: stage, limit: BUILD_MS });
	if (!existsSync(join(stage, 'build/index.js'))) throw new Error('빌드 산출물이 없다');
	state.ready = goal;
	writeState(state);
}

const answers = ({ env }) =>
	fetch(`http://127.0.0.1:${env.PORT}/activity.json`, { signal: AbortSignal.timeout(10_000) }).then(activityOf).then((report) => report !== null, () => false);

/**
 * 끝나지 않은 바꿔 끼우기를 앞 판으로 되돌리고, 끝내 답하지 않는 서비스의 이름을 낸다. 서비스마다 따로 되돌려 하나가 실패해도 나머지는
 * 살린다. 설치가 멈추며 지운 서비스 정의는 기록해 둔 값으로 다시 짓는다. 체크아웃에서 직접 고친 파일은 남긴다. 답하지 않는 서비스가
 * 있으면 기록을 지우지 않아 다음 회차가 다시 해 본다. 새 빌드를 놓기 전이면 도는 허브는 앞 판 그대로이므로 파일만 되돌리고 다시 띄우지
 * 않는다
 */
async function restore(state) {
	const { from, to, targets, was } = state.switching;
	// 손으로 돌린 설치가 이 체크아웃에서 빌드하고 있을 수 있다
	if (!targets.every(({ name }) => hold(name))) throw new Held(`${INTRUDED}. 끝나면 앞 판으로 되돌린 뒤 다시 올린다`);
	const down = [];
	const untouched = existsSync(kept('next'));
	const head = git('rev-parse', 'HEAD');
	if (!onMain() || (head !== from && head !== to)) {
		// 끊긴 사이에 사람이 체크아웃을 옮겼다. 그 커밋과 빌드는 건드리지 않는다
		for (const service of targets) if (!(await answers(service))) down.push(service.name);
		if (down.length > 0) throw new Held(`갱신이 끊긴 뒤 체크아웃이 바뀌어 ${down.join(', ')} 허브를 되돌리지 못한다. install.sh 로 다시 설치한다`);
		for (const { name } of targets) state.installed[name] = null;
	} else {
		if (head !== from) git('reset', '--quiet', '--keep', from);
		if (existsSync(kept('previous'))) {
			rmSync(build, { recursive: true, force: true });
			renameSync(kept('previous'), build);
		}
		if (from !== to) {
			await installPackages(state, checkout, PACKAGES_MS).catch((error) => say(`앞 판의 의존성을 다시 맞추지 못했다: ${error.message}`));
		}
		for (const service of untouched ? [] : targets) {
			if (state.group !== null) throw new Held('멈춘 설치가 끝나지 않아 앞 판으로 되돌리지 못했다. 5분마다 다시 해 본다');
			const back = await install(service, state).then(() => true, () => false);
			// 되돌린 빌드는 체크아웃의 커밋이 아니라 앞서 돌던 판이다
			state.installed[service.name] = back ? was[service.name] : null;
			if (!back && !(await answers(service))) down.push(service.name);
		}
	}
	state.switching = down.length === 0 ? null : { from, to: from, was, targets: targets.filter(({ name }) => down.includes(name)) };
	writeState(state);
	rmSync(kept('next'), { recursive: true, force: true });
	return down;
}

/** 앞 회차가 남긴 바꿔 끼우기를 되돌린다. 손으로 돌린 설치가 끼어들었으면 false 를 낸다 */
async function recover(state) {
	const names = state.switching.targets.map(({ name }) => name);
	try {
		if (!names.every(hold)) {
			say('다른 설치가 돌고 있어 끝나지 않은 갱신을 아직 되돌리지 않는다');
			return false;
		}
		say('끝나지 않은 갱신을 앞 판으로 되돌린다');
		const down = await restore(state);
		if (down.length > 0) throw new Held(`${down.join(', ')} 허브를 띄우지 못했다. 5분마다 다시 해 본다`);
		return true;
	} finally {
		names.forEach(release);
	}
}

async function round(state, now) {
	if (await stillRunning(state)) return say('끊긴 회차의 명령이 아직 돌고 있다');
	if (state.switching !== null) {
		mark('failed', 'install', state.switching.to);
		if (!(await recover(state))) return mark('waiting', 'busy');
	}
	mark('failed', 'checkout');
	const all = services();
	if (all.length === 0) throw new Held('이 체크아웃으로 띄운 허브 서비스가 없다');
	if (!onMain()) throw new Held('허브 체크아웃이 main 브랜치가 아니라 갱신하지 않는다');
	if (!succeeds(() => git('fetch', '--quiet', 'origin', 'main'))) {
		mark('waiting', 'offline');
		return say('원격에 닿지 못했다. 다음 회차에 다시 본다');
	}
	const before = git('rev-parse', 'HEAD');
	if (!succeeds(() => git('merge-base', '--is-ancestor', 'HEAD', 'origin/main'))) {
		throw new Held('허브 체크아웃에 원격 main 에 없는 커밋이 있어 갱신하지 않는다');
	}
	// 처음 보는 서비스는 손으로 설치한 것이므로 체크아웃의 판으로 돈다고 본다
	for (const { name } of all) if (!(name in state.installed)) state.installed[name] = before;

	const candidates = git('rev-list', '--first-parent', `--max-count=${CANDIDATES}`, 'HEAD..origin/main').split('\n').filter(Boolean);
	// 사람이 체크아웃만 앞서 옮겨 둔 판도 검사를 통과해야 올린다
	if (all.some(({ name }) => state.installed[name] !== before)) candidates.push(before);
	mark('waiting', 'checks-unread', candidates[0]);
	const newest = candidates.length > 0 ? verdict(candidates[0]) : null;
	const goal = newest === 'passed' ? candidates[0] : candidates.slice(1).find((commit) => verdict(commit) === 'passed');
	const names = all.map(({ name }) => name).filter((name) => state.installed[name] !== goal);
	if (goal === undefined || names.length === 0) {
		state.told = null;
		if (candidates[0] === goal) mark('current', null, goal ?? before);
		else mark('waiting', newest === 'failed' ? 'checks-failed' : 'checks');
		return;
	}
	const short = goal.slice(0, 8);
	mark('again', null, goal);
	if (state.failed?.commit === goal && Date.now() - state.failed.at < RETRY_MS) return;
	mark('failed', 'checkout');

	if (!succeeds(() => git('diff', '--cached', '--quiet'))) throw new Held('허브 체크아웃에 커밋하지 않은 스테이징이 있어 갱신하지 않는다');
	mark('failed', 'node');
	const node = git('show', goal + ':.node-version');
	if ('v' + node !== process.version) throw new Held(`새 판 ${short} 은 Node ${node} 이 필요하다. 그 판을 설치하고 허브와 자동 갱신을 다시 설치한다`);
	// 빌드가 발표나 편집을 느리게 하지 않게 빌드하기 전에도 본다
	mark('waiting', 'no-answer');
	const busy = await anyInUse(all, now);
	if (busy !== null) return putOff(short, busy);
	try {
		mark('failed', 'build');
		await prepare(goal, state);
		mark('failed', 'install');
		// 도는 허브를 내리기 전에 Tailscale 과 동기화 설정 같은 설치 조건과 HTTPS 주소를 새 판의 스크립트로 확인한다. 그 요청은
		// 허브가 쓰는 것으로 세지 않는다
		for (const service of all) run(join(stage, 'ops/macos/install.sh'), [...installArgs(service), '--check']);
	} catch (error) {
		state.failed = { commit: goal, at: Date.now() };
		say(firstLine(error));
		throw new Held(`새 판 ${short} 을 준비하지 못했다. 허브는 지금 판으로 계속 돈다`);
	}

	try {
		mark('waiting', 'busy');
		if (!all.every(({ name }) => hold(name))) return say('다른 설치가 돌고 있다. 다음 회차에 다시 본다');
		await switchTo(before, goal, names, state, now);
	} finally {
		for (const { name } of all) release(name);
	}
}

/** 준비한 판으로 바꿔 끼운다. 허브가 내려가 있는 것은 서비스마다 install.sh 가 다시 띄우는 동안이다 */
async function switchTo(from, to, names, state, now) {
	const short = to.slice(0, 8);
	// 준비하는 몇 분 사이에 서비스 정의나 체크아웃이 바뀌었거나 누가 허브를 열었을 수 있다
	const all = services();
	mark('waiting', 'retry');
	rmSync(kept('previous'), { recursive: true, force: true });
	rmSync(kept('next'), { recursive: true, force: true });
	run('cp', ['-Rp', join(stage, 'build'), kept('next')]);
	const busy = await anyInUse(all, now);
	if (busy !== null) return putOff(short, busy);
	if (git('rev-parse', 'HEAD') !== from || !onMain()) return say('준비하는 사이에 체크아웃이 바뀌었다. 다음 회차에 다시 본다');

	const targets = all.filter(({ name }) => names.includes(name));
	state.switching = { from, to, targets, was: { ...state.installed } };
	writeState(state);
	if (!succeeds(() => git('merge', '--quiet', '--ff-only', '--no-overwrite-ignore', to))) {
		state.switching = null;
		mark('failed', 'checkout');
		throw new Held('허브 체크아웃에서 직접 고친 파일이 새 판과 겹쳐 갱신하지 않는다');
	}
	try {
		// 의존성은 미리 빌드하며 받아 두었으므로 몇 초면 맞춘다. 그래도 그사이에 누가 열었는지 한 번 더 본다
		await installPackages(state, checkout, PACKAGES_MS);
		const opened = await anyInUse(all, now);
		if (opened !== null) {
			await restore(state);
			return putOff(short, opened);
		}
		if (existsSync(build)) renameSync(build, kept('previous'));
		renameSync(kept('next'), build);
		for (const service of targets) {
			say(`${service.name} 을 ${short} 으로 올린다`);
			await install(service, state);
			state.installed[service.name] = to;
		}
	} catch (error) {
		say(firstLine(error));
		// 끼어든 설치는 새 판의 잘못이 아니다
		if (error.message === INTRUDED) mark('waiting', 'busy');
		else {
			mark('failed', 'rolled-back');
			state.failed = { commit: to, at: Date.now() };
		}
		if (state.group !== null) throw new Held(`새 판 ${short} 의 설치가 멈춘 채 끝나지 않는다. 끝나면 앞 판으로 되돌린다`);
		const down = await restore(state);
		throw new Held(down.length === 0
			? `새 판 ${short} 을 설치하지 못해 앞 판으로 되돌렸다`
			: `새 판 ${short} 을 설치하지 못했고 ${down.join(', ')} 허브를 되살리지 못했다. 5분마다 다시 해 본다`);
	}
	Object.assign(state, { switching: null, failed: null, told: null, ready: null });
	writeState(state);
	rmSync(kept('previous'), { recursive: true, force: true });
	clearStage();
	mark('updated');
	say(`${short} 으로 올렸다`);
}

/** 회차는 한 번에 하나만 돈다. 강제로 끝난 회차가 남긴 잠금은 그 프로세스가 없으면 거둔다 */
function lock() {
	const file = join(own, 'pid');
	const mine = `${file}.${process.pid}`;
	// 재부팅 뒤에는 같은 번호를 다른 프로그램이 쓸 수 있다
	const running = () => succeeds(() => {
		if (!run('ps', ['-o', 'command=', '-p', readFileSync(file, 'utf8')]).includes('auto-update.mjs')) throw new Error();
	});
	mkdirSync(own, { recursive: true });
	// 다른 회차가 빈 잠금을 읽지 않게 번호를 적은 파일을 만들어 잇는다
	writeFileSync(mine, String(process.pid));
	try {
		for (const retry of [true, false]) {
			if (succeeds(() => linkSync(mine, file))) return () => rmSync(file, { force: true });
			if (!retry || running()) return null;
			rmSync(file, { force: true });
		}
		return null;
	} finally {
		rmSync(mine, { force: true });
	}
}

/** 켜고 끌 때는 도는 회차가 끝나기를 기다린다. 바꿔 끼우는 중에 끊으면 허브가 내려간 채 남는다 */
async function waitForLock() {
	for (let told = false; ; told = true) {
		const unlock = lock();
		if (unlock !== null) return unlock;
		if (!told) console.log('갱신하는 중이다. 끝나면 이어서 한다');
		await sleep(1000);
	}
}

async function runOnce(now) {
	const unlock = lock();
	if (unlock === null) return say('앞 회차가 아직 돌고 있다');
	try {
		const state = readState();
		try {
			await round(state, now);
		} catch (error) {
			process.exitCode = 1;
			tell(state, error instanceof Held ? error.message : '자동 갱신이 멈췄다: ' + firstLine(error));
		} finally {
			writeState(state);
			// 자동 갱신을 켜지 않고 손으로만 돌리는 허브에 남기면 하루 뒤부터 확인이 멈췄다고 보인다
			if (outcome !== null && existsSync(definition)) eachData((data) => recordUpdate(data, outcome));
		}
	} finally {
		unlock();
	}
}

/** 이 체크아웃으로 띄운 서비스의 데이터 폴더마다 한다. 화면에 보일 기록일 뿐이라 적지 못해도 갱신은 그대로 끝난다 */
function eachData(act) {
	succeeds(() => {
		for (const { env } of services()) if (env.HUB_DATA_DIR) succeeds(() => act(env.HUB_DATA_DIR));
	});
}

const xml = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const domain = 'gui/' + process.getuid();

function unload() {
	succeeds(() => run('launchctl', ['bootout', `${domain}/${LABEL}`]));
	rmSync(definition, { force: true });
}

async function off() {
	const unlock = await waitForLock();
	try {
		unload();
		eachData(forgetUpdate);
		const state = readState();
		// 끊긴 갱신을 되돌릴 다음 회차가 없으므로 여기서 되돌린다
		if ((await stillRunning(state)) || (state.switching !== null && !(await recover(state)))) {
			throw new Held('자동 갱신은 껐다. 도는 설치가 끝난 뒤 off 를 한 번 더 돌린다');
		}
		rmSync(kept('next'), { recursive: true, force: true });
		clearStage();
		// 꺼 둔 사이에는 손으로 설치하므로 다시 켤 때 그때의 판부터 센다
		rmSync(stateFile, { force: true });
	} finally {
		unlock();
	}
}

async function on() {
	if (services().length === 0) throw new Held('이 체크아웃으로 띄운 허브 서비스가 없다. ops/macos/install.sh 로 먼저 띄운다');
	const where = (command) => dirname(run('/bin/sh', ['-c', 'command -v "$1"', 'sh', command]));
	const required = (command) => {
		try {
			return where(command);
		} catch {
			throw new Held(`${command} 을 찾지 못했다. 설치한 뒤 다시 돌린다`);
		}
	};
	// launchd 는 셸 설정을 읽지 않으므로 쓰는 명령의 폴더를 적어 둔다. install.sh 가 짓는 서비스의 PATH 도 이 차례를 따른다.
	// tailscale 은 PATH 에 없으면 install.sh 가 앱 안의 것을 찾는다
	const node = realpathSync(process.execPath);
	const folders = [dirname(node), required('pnpm'), required('git'), required('gh')];
	succeeds(() => folders.push(where('tailscale')));
	const path = [...new Set([...folders, '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(delimiter);
	// 셸에만 있는 토큰이나 설정에 기대지 않는지, launchd 가 줄 환경으로 본다
	const env = { HOME: homedir(), USER: userInfo().username, PATH: path, GIT_TERMINAL_PROMPT: '0' };
	// 회차가 판정을 물을 때처럼 지금 쓰는 계정으로 저장소를 읽어 본다. gh auth status 는 함께 로그인해 둔 다른 계정의 토큰이 무효여도 실패한다
	if (!succeeds(() => run('gh', ['api', 'repos/{owner}/{repo}', '--jq', '.id'], { cwd: checkout, env }))) {
		throw new Held('gh 로 이 저장소를 읽지 못했다. 인터넷 연결과 로그인을 본다. 셸의 토큰은 자동 갱신에 닿지 않으니 gh auth login 뒤에 다시 돌린다');
	}
	if (!succeeds(() => run('git', ['-C', checkout, 'ls-remote', '--exit-code', 'origin', 'refs/heads/main'], { env }))) {
		throw new Held('체크아웃의 원격 origin 에서 main 을 읽지 못했다. 암호를 묻지 않고 git fetch 가 되는지 본다');
	}
	const unlock = await waitForLock();
	try {
		unload();
	} finally {
		unlock();
	}
	mkdirSync(dirname(logFile), { recursive: true });
	writeFileSync(definition, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>${LABEL}</string>
	<key>ProgramArguments</key>
	<array>
		<string>${xml(node)}</string>
		<string>${xml(script)}</string>
		<string>run</string>
	</array>
	<key>EnvironmentVariables</key>
	<dict>
		<key>PATH</key>
		<string>${xml(path)}</string>
	</dict>
	<key>RunAtLoad</key>
	<true/>
	<key>StartInterval</key>
	<integer>${EVERY_SECONDS}</integer>
	<!-- 적지 않으면 macOS 가 빌드와 재시작을 늦춰 허브를 쓸 수 없는 시간이 길어진다 -->
	<key>ProcessType</key>
	<string>Interactive</string>
	<key>StandardOutPath</key>
	<string>${xml(logFile)}</string>
	<key>StandardErrorPath</key>
	<string>${xml(logFile)}</string>
</dict>
</plist>
`, { mode: 0o600 });
	run('launchctl', ['bootstrap', domain, definition]);
	console.log(`자동 갱신을 켰다. 로그: ${logFile}`);
}

const [command, ...rest] = process.argv.slice(2);
const now = rest[0] === '--now';
try {
	if (command === 'on' && rest.length === 0) await on();
	else if (command === 'off' && rest.length === 0) {
		await off();
		console.log('자동 갱신을 껐다. 허브 서비스는 그대로 두었다');
	} else if (command === 'run' && rest.length === (now ? 1 : 0)) await runOnce(now);
	else throw new Held('쓰는 법: node ops/macos/auto-update.mjs on | off | run [--now]');
} catch (error) {
	console.error(error instanceof Held ? error.message : firstLine(error));
	process.exitCode = 1;
}
