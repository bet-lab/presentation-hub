#!/usr/bin/env node
// 머지된 새 판을 허브 서비스에 저절로 올린다. 이 파일에는 기기의 경로·호스트 이름·포트를 적지 않는다.
//
//   node ops/macos/auto-update.mjs on          5분마다 도는 LaunchAgent 를 건다
//   node ops/macos/auto-update.mjs off         걷는다. 허브 서비스는 그대로 둔다
//   node ops/macos/auto-update.mjs run         한 번 돈다(LaunchAgent 가 부른다)
//   node ops/macos/auto-update.mjs run --now   한 번 돈다. 허브를 쓰는 중이어도 기다리지 않는다
//
// 한 회차가 하는 일: 원격 main 을 가져온다 → CI 를 통과한 가장 새 커밋을 고른다 → 이 체크아웃으로 띄운 허브를 아무도 쓰지 않는지
// 본다 → 그 커밋으로 옮기고 서비스마다 install.sh 를 다시 돌린다. 설치에 실패하면 앞 판으로 되돌려 다시 설치하고 macOS 알림을 낸다.
// 서비스의 이름·내용 폴더·동기화·훅 진단값은 이미 설치된 정의에서 읽어 그대로 다시 준다.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LABEL = 'dev.presentation-hub-update';
const SERVICE = /^dev\.presentation-hub\.([a-z0-9][a-z0-9-]*)\.plist$/;
const EVERY_SECONDS = 300;
/** 이 판정이 모두 성공한 커밋만 올린다. e2e-webkit 은 macOS 러너의 대기열에 하루 넘게 머물 때가 있어 기다리지 않는다 */
const CHECKS = ['check', 'e2e-chrome'];
/** 한 회차에 판정을 물을 커밋의 수. 새것부터 본다 */
const CANDIDATES = 10;
/** 마지막 요청 뒤로 이만큼 조용해야 비었다고 본다. 허브 화면은 보이는 동안 15초마다 묻는다 */
const QUIET_SECONDS = 10 * 60;
/** 발표 화면은 연 뒤로 묻지 않는다. 연 지 이만큼 지나야 끝난 것으로 본다 */
const TALK_SECONDS = 2 * 60 * 60;
/** 이 시(기기의 시간)에는 화면이 열려 있어도 밀린 것을 올린다 */
const NIGHT_HOUR = 4;
/** 설치에 실패한 판을 다시 해 보기까지 */
const RETRY_MS = 60 * 60 * 1000;

const script = realpathSync(fileURLToPath(import.meta.url));
const checkout = realpathSync(join(dirname(script), '../..'));
const agents = join(homedir(), 'Library/LaunchAgents');
const support = join(homedir(), 'Library/Application Support/presentation-hub');
const definition = join(agents, LABEL + '.plist');
const logFile = join(homedir(), 'Library/Logs/presentation-hub/auto-update.log');
const own = join(support, '.auto-update');
const stateFile = join(own, 'state.json');

/** 사람이 풀어야 다시 도는 까닭. 글을 그대로 알린다 */
class Held extends Error {}

const say = (text) => console.log(`${new Date().toISOString()} ${text}`);
const run = (command, args, options = {}) =>
	execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000, ...options }).trim();
const git = (...args) => run('git', ['-C', checkout, ...args], { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
const succeeds = (action) => {
	try {
		action();
		return true;
	} catch {
		return false;
	}
};

/** installed 는 서비스마다 이 작업이 마지막으로 설치한 커밋, failed 는 설치하지 못한 판, told 는 이미 알린 까닭이다 */
function readState() {
	const empty = { installed: {}, failed: null, told: null };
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

/** 쓰는 중이면 그 까닭을, 비었으면 null 을 낸다. 답을 알아보지 못하면 쓰는 중으로 본다 */
async function inUse({ name, env }) {
	let response;
	try {
		response = await fetch(`http://127.0.0.1:${env.PORT}/activity.json`, { signal: AbortSignal.timeout(10_000) });
	} catch (error) {
		// 서버가 꺼져 있으면 끊길 화면도 없다
		return error.cause?.code === 'ECONNREFUSED' ? null : `${name} 이 답하지 않는다`;
	}
	const report = response.ok ? await response.json().catch(() => null) : null;
	if (typeof report?.active !== 'number' || typeof report.idleSeconds !== 'number') return `${name} 을 쓰는지 알 수 없다`;
	if (report.active > 0) return `${name} 의 화면이 열려 있다`;
	if (report.idleSeconds < QUIET_SECONDS) return `${name} 을 ${report.idleSeconds}초 전에 썼다`;
	if (report.talkSeconds !== null && report.talkSeconds < TALK_SECONDS) return `${name} 에서 ${Math.floor(report.talkSeconds / 60)}분 전에 발표 화면을 열었다`;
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

function install({ name, env, httpsPort }) {
	const args = ['--name', name, '--port', env.PORT, '--https-port', String(httpsPort), '--checkout', checkout, '--content', env.PRESENTATION_CONTENT];
	if (env.HUB_SYNC_REMOTE) args.push('--sync-remote', env.HUB_SYNC_REMOTE);
	if (env.HUB_MEDIA_STORE) args.push('--media-store', env.HUB_MEDIA_STORE);
	const proof = env.HUB_WRITER_HOOK_PROOF ? { HUB_WRITER_HOOK_PROOF: env.HUB_WRITER_HOOK_PROOF } : {};
	// 빌드와 설치가 쓴 글은 로그로 간다
	execFileSync(join(checkout, 'ops/macos/install.sh'), args, {
		env: { ...process.env, ...proof }, stdio: ['ignore', 'inherit', 'inherit'], timeout: 20 * 60_000
	});
}

/** 앞 판으로 되돌려 이번에 손댄 서비스를 다시 설치한다. 체크아웃에서 직접 고친 파일은 남긴다 */
function restore(previous, touched) {
	return succeeds(() => {
		git('reset', '--quiet', '--keep', previous);
		for (const service of touched) install(service);
	});
}

async function round(state, now) {
	const all = services();
	if (all.length === 0) throw new Held('이 체크아웃으로 띄운 허브 서비스가 없다');
	if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'main') throw new Held('허브 체크아웃이 main 브랜치가 아니라 갱신하지 않는다');
	if (!succeeds(() => git('fetch', '--quiet', 'origin', 'main'))) return say('원격에 닿지 못했다. 다음 회차에 다시 본다');
	const before = git('rev-parse', 'HEAD');
	if (!succeeds(() => git('merge-base', '--is-ancestor', 'HEAD', 'origin/main'))) {
		throw new Held('허브 체크아웃에 원격 main 에 없는 커밋이 있어 갱신하지 않는다');
	}

	const ahead = git('rev-list', '--first-parent', `--max-count=${CANDIDATES}`, 'HEAD..origin/main').split('\n').filter(Boolean);
	const goal = ahead.find(passed) ?? before;
	const short = goal.slice(0, 8);
	const stale = all.filter(({ name }) => state.installed[name] !== goal);
	if (stale.length === 0) {
		state.told = null;
		return;
	}
	if (state.failed?.commit === goal && Date.now() - state.failed.at < RETRY_MS) return;

	const node = git('show', goal + ':.node-version');
	if ('v' + node !== process.version) throw new Held(`새 판 ${short} 은 Node ${node} 이 필요하다. 그 판을 설치하고 허브와 자동 갱신을 다시 설치한다`);
	if (all.some(({ name }) => existsSync(join(support, name, '.lock')))) return say('다른 설치가 돌고 있다. 다음 회차에 다시 본다');
	if (!now && new Date().getHours() !== NIGHT_HOUR) {
		// 한 체크아웃의 빌드를 함께 쓰므로 하나라도 쓰는 중이면 모두 미룬다
		for (const service of all) {
			const reason = await inUse(service);
			if (reason !== null) return say(`${short} 을 미룬다: ${reason}`);
		}
	}

	if (goal !== before && !succeeds(() => git('merge', '--quiet', '--ff-only', goal))) {
		throw new Held('허브 체크아웃에서 직접 고친 파일이 새 판과 겹쳐 갱신하지 않는다');
	}
	const touched = [];
	try {
		for (const service of stale) {
			say(`${service.name} 을 ${short} 으로 올린다`);
			touched.push(service);
			install(service);
			state.installed[service.name] = goal;
			writeState(state);
		}
	} catch {
		state.failed = { commit: goal, at: Date.now() };
		const back = goal !== before && restore(before, touched);
		for (const { name } of touched) {
			if (back) state.installed[name] = before;
			else delete state.installed[name];
		}
		throw new Held(back ? `새 판 ${short} 을 설치하지 못해 앞 판으로 되돌렸다` : `${short} 을 설치하지 못했다. 허브가 꺼져 있을 수 있다`);
	}
	state.failed = null;
	state.told = null;
	say(`${short} 으로 올렸다`);
}

/** 회차는 한 번에 하나만 돈다. 강제로 끝난 회차가 남긴 잠금은 그 프로세스가 없으면 거둔다 */
function lock() {
	const file = join(own, 'pid');
	mkdirSync(own, { recursive: true });
	for (const retry of [true, false]) {
		try {
			writeFileSync(file, String(process.pid), { flag: 'wx' });
			return () => rmSync(file, { force: true });
		} catch (error) {
			if (error.code !== 'EEXIST') throw error;
			const owner = Number(readFileSync(file, 'utf8'));
			if (!retry || (owner > 0 && succeeds(() => process.kill(owner, 0)))) return null;
			rmSync(file, { force: true });
		}
	}
	return null;
}

async function runOnce(now) {
	const unlock = lock();
	if (unlock === null) return say('앞 회차가 아직 돌고 있다');
	const state = readState();
	try {
		await round(state, now);
	} catch (error) {
		process.exitCode = 1;
		tell(state, error instanceof Held ? error.message : '자동 갱신이 멈췄다: ' + String(error.stderr || error.message).trim().split('\n')[0]);
	} finally {
		writeState(state);
		unlock();
	}
}

const xml = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const domain = 'gui/' + process.getuid();

function off() {
	succeeds(() => run('launchctl', ['bootout', `${domain}/${LABEL}`]));
	rmSync(definition, { force: true });
}

function on() {
	if (services().length === 0) throw new Held('이 체크아웃으로 띄운 허브 서비스가 없다. ops/macos/install.sh 로 먼저 띄운다');
	const where = (command) => {
		try {
			return dirname(run('/bin/sh', ['-c', 'command -v "$1"', 'sh', command]));
		} catch {
			throw new Held(`${command} 을 찾지 못했다. 설치한 뒤 다시 돌린다`);
		}
	};
	// launchd 는 셸 설정을 읽지 않으므로 쓰는 명령의 폴더를 적어 둔다. install.sh 가 짓는 서비스의 PATH 도 이 차례를 따른다
	const node = realpathSync(process.execPath);
	const path = [...new Set([dirname(node), where('pnpm'), where('git'), where('gh'), '/usr/bin', '/bin', '/usr/sbin', '/sbin'])].join(delimiter);
	if (!succeeds(() => run('gh', ['auth', 'status', '--hostname', 'github.com'], { env: { ...process.env, PATH: path } }))) {
		throw new Held('gh 로 GitHub 에 로그인하지 않았다. gh auth login 뒤에 다시 돌린다');
	}
	off();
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
	<!-- 적지 않으면 macOS 가 빌드를 늦춰 허브를 쓸 수 없는 시간이 길어진다 -->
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
	if (command === 'on' && rest.length === 0) on();
	else if (command === 'off' && rest.length === 0) {
		off();
		console.log('자동 갱신을 껐다. 허브 서비스는 그대로 두었다');
	} else if (command === 'run' && rest.length === (now ? 1 : 0)) await runOnce(now);
	else throw new Held('쓰는 법: node ops/macos/auto-update.mjs on | off | run [--now]');
} catch (error) {
	console.error(error instanceof Held ? error.message : String(error.stderr || error.message));
	process.exitCode = 1;
}
