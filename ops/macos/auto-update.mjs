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
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const LABEL = 'dev.presentation-hub-update';
const SERVICE = /^dev\.presentation-hub\.([a-z0-9][a-z0-9-]*)\.plist$/;
const EVERY_SECONDS = 300;
/** 이 판정이 모두 성공한 커밋만 올린다. e2e-webkit 은 macOS 러너의 대기열에 하루 넘게 머물 때가 있어 기다리지 않는다 */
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

const script = realpathSync(fileURLToPath(import.meta.url));
const checkout = realpathSync(join(dirname(script), '../..'));
const build = join(checkout, 'build');
const agents = join(homedir(), 'Library/LaunchAgents');
const support = join(homedir(), 'Library/Application Support/presentation-hub');
const definition = join(agents, LABEL + '.plist');
const logFile = join(homedir(), 'Library/Logs/presentation-hub/auto-update.log');
const own = join(support, '.auto-update');
const stateFile = join(own, 'state.json');
/** 바꿔 끼우기 전의 빌드 */
const previous = join(own, 'previous-build');
/** 새 판을 미리 빌드하는 작업 폴더 */
const stage = join(homedir(), 'Library/Caches/presentation-hub-update/next');

// 훅 진단값은 서비스 정의에서 읽어 install.sh 에만 준다. 빌드와 다른 명령에는 넘기지 않는다
delete process.env.HUB_WRITER_HOOK_PROOF;

/** 사람이 알아야 하는 까닭. 글을 그대로 알린다 */
class Held extends Error {}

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
const onMain = () => git('rev-parse', '--abbrev-ref', 'HEAD') === 'main';

/**
 * installed 는 서비스마다 도는 판(모르면 null), failed 는 올리지 못한 판, told 는 이미 알린 까닭, ready 는 미리 빌드해 둔 판이다.
 * switching 은 바꿔 끼우는 중인 일이다. 회차가 끊기면 다음 회차가 이것을 보고 앞 판으로 되돌린다
 */
function readState() {
	const empty = { installed: {}, failed: null, told: null, ready: null, switching: null };
	return existsSync(stateFile) ? { ...empty, ...JSON.parse(readFileSync(stateFile, 'utf8')) } : empty;
}

function writeState(state) {
	writeFileSync(stateFile + '.tmp', JSON.stringify(state) + '\n');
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
async function runLong(command, args, { limit, started = () => {}, ...options }) {
	const child = spawn(command, args, { stdio: ['ignore', 'inherit', 'inherit'], ...options, detached: true });
	const ended = new Promise((done, failed) => {
		child.once('error', failed);
		child.once('exit', (code, signal) => (code === 0 ? done() : failed(new Error(`${command} 이 실패했다(${code ?? signal})`))));
	});
	if (child.pid === undefined) return ended;
	const timer = setTimeout(() => void endGroup(child.pid), limit);
	try {
		started(child.pid);
		await ended;
	} finally {
		clearTimeout(timer);
		await endGroup(child.pid);
	}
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

/**
 * 쓰는 중이면 그 까닭을, 비었으면 null 을 낸다. 답을 알아보지 못하면 쓰는 중으로 본다.
 * force 면 열린 화면은 보지 않고 답하는 중인 요청만 본다
 */
async function inUse({ name, env }, force) {
	for (let turn = 0; ; turn += 1) {
		let response;
		try {
			response = await fetch(`http://127.0.0.1:${env.PORT}/activity.json`, { signal: AbortSignal.timeout(10_000) });
		} catch (error) {
			// 서버가 꺼져 있으면 끊길 화면도 없다
			return force || error.cause?.code === 'ECONNREFUSED' ? null : `${name} 이 답하지 않는다`;
		}
		const report = response.ok ? await response.json().catch(() => null) : null;
		if (typeof report?.answering !== 'number' || typeof report.watching !== 'number' || typeof report.idleSeconds !== 'number') {
			return force ? null : `${name} 을 쓰는지 알 수 없다`;
		}
		if (report.answering > 0) {
			// 화면이 상태를 묻는 짧은 요청이면 곧 끝난다
			if (turn === 10) return `${name} 이 저장 같은 요청에 답하는 중이다`;
			await sleep(500);
			continue;
		}
		if (force) return null;
		if (report.watching > 0) return `${name} 의 화면이 열려 있다`;
		if (report.idleSeconds < QUIET_SECONDS) return `${name} 을 ${report.idleSeconds}초 전에 썼다`;
		if (report.talkSeconds !== null && report.talkSeconds < TALK_SECONDS) return `${name} 에서 ${Math.floor(report.talkSeconds / 60)}분 전에 발표 화면을 열었다`;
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

/** 필요한 판정이 모두 끝났고 성공했는지. 다시 돌린 잡은 GitHub 가 마지막 것만 준다 */
function passed(commit) {
	const lines = run('gh', ['api', `repos/{owner}/{repo}/commits/${commit}/check-runs?per_page=100`, '--jq',
		'.check_runs[] | select(.app.slug == "github-actions") | .name + " " + (.conclusion // "-")'], { cwd: checkout }).split('\n');
	return CHECKS.every((name) => {
		const results = lines.filter((line) => line.startsWith(name + ' '));
		return results.length > 0 && results.every((line) => line === name + ' success');
	});
}

/** 지금 이 회차가 쥔 서비스 잠금. install.sh 와 같은 폴더라 손으로 돌린 설치와 겹치지 않는다 */
const held = new Set();
const lockOf = (name) => join(support, name, '.lock');
const release = (name) => {
	if (held.delete(name)) succeeds(() => rmdirSync(lockOf(name)));
};
const holdAll = (names) => names.every((name) => succeeds(() => mkdirSync(lockOf(name))) && held.add(name));

function installArgs({ name, env, httpsPort }) {
	const args = ['--name', name, '--port', env.PORT, '--https-port', String(httpsPort), '--checkout', checkout, '--content', env.PRESENTATION_CONTENT];
	if (env.HUB_SYNC_REMOTE) args.push('--sync-remote', env.HUB_SYNC_REMOTE);
	if (env.HUB_MEDIA_STORE) args.push('--media-store', env.HUB_MEDIA_STORE);
	return [...args, '--built'];
}

/** 이미 바꿔 끼운 빌드로 서비스를 다시 띄운다. 잠금은 install.sh 가 스스로 잡으므로 바로 앞에서 푼다 */
async function install(service, state) {
	const proof = service.env.HUB_WRITER_HOOK_PROOF ? { HUB_WRITER_HOOK_PROOF: service.env.HUB_WRITER_HOOK_PROOF } : {};
	const started = (pid) => {
		state.switching.group = pid;
		writeState(state);
	};
	release(service.name);
	try {
		await runLong(join(checkout, 'ops/macos/install.sh'), installArgs(service), { env: { ...process.env, ...proof }, limit: INSTALL_MS, started });
	} catch (error) {
		// 강제로 끝낸 설치는 제 잠금을 남긴다. 그 묶음이 모두 끝난 뒤라 지워도 된다
		succeeds(() => rmdirSync(lockOf(service.name)));
		throw error;
	}
}

// CI 를 적지 않으면 pnpm 이 의존성 폴더를 새로 깔지 물으려다 멈춘다
const installPackages = (cwd) => runLong('pnpm', ['install', '--frozen-lockfile'], { cwd, env: { ...process.env, CI: 'true' }, limit: BUILD_MS });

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
	await installPackages(stage);
	await runLong('pnpm', ['build'], { cwd: stage, limit: BUILD_MS });
	if (!existsSync(join(stage, 'build/index.js'))) throw new Error('빌드 산출물이 없다');
	state.ready = goal;
	writeState(state);
}

const answers = ({ env }) =>
	fetch(`http://127.0.0.1:${env.PORT}/`, { redirect: 'manual', signal: AbortSignal.timeout(10_000) }).then(({ status }) => status < 500, () => false);

/**
 * 끝나지 않은 바꿔 끼우기를 앞 판으로 되돌리고, 끝내 답하지 않는 서비스의 이름을 낸다. 서비스마다 따로 되돌려 하나가 실패해도 나머지는
 * 살린다. 체크아웃에서 직접 고친 파일은 남긴다. 답하지 않는 서비스가 있으면 기록을 지우지 않아 다음 회차가 다시 해 본다
 */
async function restore(state) {
	const { from, to, names } = state.switching;
	const targets = services().filter(({ name }) => names.includes(name));
	const down = [];
	const head = git('rev-parse', 'HEAD');
	if (!onMain() || (head !== from && head !== to)) {
		// 끊긴 사이에 사람이 체크아웃을 옮겼다. 그 커밋과 빌드는 건드리지 않는다
		for (const service of targets) if (!(await answers(service))) down.push(service.name);
		if (down.length > 0) throw new Held(`갱신이 끊긴 뒤 체크아웃이 바뀌어 ${down.join(', ')} 허브를 되돌리지 못한다. install.sh 로 다시 설치한다`);
		for (const { name } of targets) state.installed[name] = null;
	} else {
		if (head !== from) git('reset', '--quiet', '--keep', from);
		if (existsSync(previous)) {
			rmSync(build, { recursive: true, force: true });
			run('mv', [previous, build]);
		}
		if (from !== to) await installPackages(checkout).catch((error) => say(`앞 판의 의존성을 다시 맞추지 못했다: ${error.message}`));
		for (const service of targets) {
			const back = await install(service, state).then(() => true, () => false);
			state.installed[service.name] = back ? from : null;
			if (!back && !(await answers(service))) down.push(service.name);
		}
	}
	state.switching = down.length === 0 ? null : { from, to: from, names: down, at: Date.now() };
	writeState(state);
	return down;
}

/** 앞 회차가 남긴 바꿔 끼우기를 먼저 되돌린다. 그 회차가 띄운 설치가 아직 돌면 false 를 낸다 */
async function recover(state) {
	const { group, names, at } = state.switching;
	// 설치의 시간 제한을 한참 넘긴 번호는 다른 프로세스의 것이다
	if (group !== undefined && alive(-group) && Date.now() - at < 6 * INSTALL_MS) {
		say('끊긴 회차의 설치가 아직 돌고 있다');
		return false;
	}
	for (const name of names) succeeds(() => rmdirSync(lockOf(name)));
	say('끝나지 않은 갱신을 앞 판으로 되돌린다');
	const down = await restore(state);
	if (down.length > 0) throw new Held(`${down.join(', ')} 허브를 띄우지 못했다. 5분마다 다시 해 본다`);
	return true;
}

async function round(state, now) {
	if (state.switching !== null && !(await recover(state))) return;
	const all = services();
	if (all.length === 0) throw new Held('이 체크아웃으로 띄운 허브 서비스가 없다');
	if (!onMain()) throw new Held('허브 체크아웃이 main 브랜치가 아니라 갱신하지 않는다');
	if (!succeeds(() => git('fetch', '--quiet', 'origin', 'main'))) return say('원격에 닿지 못했다. 다음 회차에 다시 본다');
	const before = git('rev-parse', 'HEAD');
	if (!succeeds(() => git('merge-base', '--is-ancestor', 'HEAD', 'origin/main'))) {
		throw new Held('허브 체크아웃에 원격 main 에 없는 커밋이 있어 갱신하지 않는다');
	}
	// 처음 보는 서비스는 손으로 설치한 것이므로 체크아웃의 판으로 돈다고 본다
	for (const { name } of all) if (!(name in state.installed)) state.installed[name] = before;

	const candidates = git('rev-list', '--first-parent', `--max-count=${CANDIDATES}`, 'HEAD..origin/main').split('\n').filter(Boolean);
	// 사람이 체크아웃만 앞서 옮겨 둔 판도 검사를 통과해야 올린다
	if (all.some(({ name }) => state.installed[name] !== before)) candidates.push(before);
	const goal = candidates.find(passed);
	const names = all.map(({ name }) => name).filter((name) => state.installed[name] !== goal);
	if (goal === undefined || names.length === 0) {
		state.told = null;
		return;
	}
	const short = goal.slice(0, 8);
	if (state.failed?.commit === goal && Date.now() - state.failed.at < RETRY_MS) return;

	const node = git('show', goal + ':.node-version');
	if ('v' + node !== process.version) throw new Held(`새 판 ${short} 은 Node ${node} 이 필요하다. 그 판을 설치하고 허브와 자동 갱신을 다시 설치한다`);
	// 빌드가 발표나 편집을 느리게 하지 않게 빌드하기 전에도 본다
	const busy = await anyInUse(all, now);
	if (busy !== null) return say(`${short} 을 미룬다: ${busy}`);
	try {
		await prepare(goal, state);
		// 도는 허브를 내리기 전에 Tailscale 과 동기화 설정 같은 설치 조건을 새 판의 스크립트로 확인한다
		for (const service of all) run(join(stage, 'ops/macos/install.sh'), [...installArgs(service), '--dry-run']);
	} catch (error) {
		state.failed = { commit: goal, at: Date.now() };
		say(firstLine(error));
		throw new Held(`새 판 ${short} 을 준비하지 못했다. 허브는 지금 판으로 계속 돈다`);
	}

	try {
		if (!holdAll(all.map(({ name }) => name))) return say('다른 설치가 돌고 있다. 다음 회차에 다시 본다');
		await switchTo({ from: before, to: goal, names, at: Date.now() }, state, now);
	} finally {
		for (const name of [...held]) release(name);
	}
}

/** 준비한 판으로 바꿔 끼운다. 허브가 내려가 있는 것은 서비스마다 install.sh 가 다시 띄우는 동안이다 */
async function switchTo(plan, state, now) {
	const short = plan.to.slice(0, 8);
	// 준비하는 몇 분 사이에 서비스 정의나 체크아웃이 바뀌었거나 누가 허브를 열었을 수 있다
	const all = services();
	if (git('rev-parse', 'HEAD') !== plan.from || !onMain()) return say('준비하는 사이에 체크아웃이 바뀌었다. 다음 회차에 다시 본다');
	const busy = await anyInUse(all, now);
	if (busy !== null) return say(`${short} 을 미룬다: ${busy}`);

	rmSync(previous, { recursive: true, force: true });
	state.switching = plan;
	writeState(state);
	if (!succeeds(() => git('merge', '--quiet', '--ff-only', '--no-overwrite-ignore', plan.to))) {
		state.switching = null;
		throw new Held('허브 체크아웃에서 직접 고친 파일이 새 판과 겹쳐 갱신하지 않는다');
	}
	try {
		await installPackages(checkout);
		if (existsSync(build)) run('mv', [build, previous]);
		run('mv', [join(stage, 'build'), build]);
		for (const service of all.filter(({ name }) => plan.names.includes(name))) {
			say(`${service.name} 을 ${short} 으로 올린다`);
			await install(service, state);
			state.installed[service.name] = plan.to;
		}
	} catch (error) {
		say(firstLine(error));
		state.failed = { commit: plan.to, at: Date.now() };
		const down = await restore(state);
		throw new Held(down.length === 0
			? `새 판 ${short} 을 설치하지 못해 앞 판으로 되돌렸다`
			: `새 판 ${short} 을 설치하지 못했고 ${down.join(', ')} 허브를 되살리지 못했다. 5분마다 다시 해 본다`);
	}
	Object.assign(state, { switching: null, failed: null, told: null, ready: null });
	writeState(state);
	rmSync(previous, { recursive: true, force: true });
	clearStage();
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
		}
	} finally {
		unlock();
	}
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
		const state = readState();
		// 끊긴 갱신을 되돌릴 다음 회차가 없으므로 여기서 되돌린다
		if (state.switching !== null && !(await recover(state))) throw new Held('자동 갱신은 껐다. 끊긴 설치가 끝난 뒤 off 를 한 번 더 돌린다');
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
	if (!succeeds(() => run('gh', ['auth', 'status', '--hostname', 'github.com'], { env }))) {
		throw new Held('gh 로 GitHub 에 로그인하지 않았다. 셸의 토큰은 자동 갱신에 닿지 않는다. gh auth login 뒤에 다시 돌린다');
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
