/**
 * 허브를 설치한 기기를 점검하고, 모자란 것마다 할 일을 명령으로 알려 준다. 설치하거나 설정을 바꾸지 않는다.
 * node scripts/setup/check.mjs [--server <주소>]
 * pnpm 스크립트로 두지 않는다. pnpm 은 스크립트를 돌리기 전에 의존성을 저절로 설치해, 점검이 기기를 바꾸게 된다.
 * 의존성을 설치하기 전과 판이 낮은 Node(14 이상)에서도 돌아야 하므로 내장 모듈만 쓰고 타입 문법을 쓰지 않는다.
 * 종료 코드는 필요한 것을 모두 갖췄으면 0, 모자라면 1, 쓰는 법이 틀리면 2 다.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HUB = fileURLToPath(new URL('../../', import.meta.url));
const MAC = process.platform === 'darwin';
/** 작업 공간 목록을 읽는 `git worktree list --porcelain -z` 가 들어온 판이다. 그보다 낮으면 허브가 읽기 전용으로 뜬다. */
const MIN_GIT = '2.36';

/** 갖췄다. */
class Ready {
	/** @param {string} text */
	constructor(text) { this.text = text; }
}
/** 고쳐야 설치를 이어 가거나 허브에 저장할 수 있다. how 는 할 일을 한 줄씩 적은 것이다. */
class Missing {
	/** @param {string} text @param {string[]} how */
	constructor(text, ...how) { this.text = text; this.how = how; }
}
/** 없어도 허브는 쓸 수 있다. */
class Optional {
	/** @param {string} text @param {string[]} how */
	constructor(text, ...how) { this.text = text; this.how = how; }
}

/** 명령을 셸 없이 돌려 표준 출력을 준다. 없는 명령이거나 실패하면 null 이다. @param {string} command @param {string[]} args */
function read(command, ...args) {
	const result = spawnSync(command, args, { cwd: homedir(), encoding: 'utf8', timeout: 20_000 });
	return result.status === 0 ? result.stdout.trim() : null;
}

/** 점으로 나눈 판을 숫자로 견준다. @param {string} version @param {string} wanted */
function atLeast(version, wanted) {
	const have = version.split('.').map(Number);
	for (const [at, need] of wanted.split('.').map(Number).entries()) {
		if ((have[at] ?? 0) !== need) return (have[at] ?? 0) > need;
	}
	return true;
}

/** 운영체제에 맞는 설치 명령. Linux 는 Ubuntu·Debian 의 것을 적는다. @param {string} name */
const install = (name) => MAC ? `brew install ${name}` : `sudo apt install ${name}`;

/** Git 의 판과, 내용 저장소의 첫 커밋에 쓸 이름과 이메일을 본다. 그 뒤의 저장은 허브가 제 이름으로 커밋한다. */
function git() {
	const version = read('git', '--version')?.match(/\d+(?:\.\d+)+/)?.[0];
	if (!version) return [new Missing('Git이 없습니다.', install('git'))];
	const found = atLeast(version, MIN_GIT)
		? new Ready('Git ' + version)
		: new Missing(`Git ${version}은 판이 낮아 저장할 수 없습니다. ${MIN_GIT} 이상이 필요합니다.`,
			...MAC ? [install('git')] : ['sudo add-apt-repository -y ppa:git-core/ppa', install('git')]);
	const known = read('git', 'config', '--get', 'user.name') && read('git', 'config', '--get', 'user.email');
	return [found, known ? new Ready('Git에 적을 이름과 이메일') : new Missing('Git에 이름과 이메일이 없어 덱 폴더의 첫 기록을 만들 수 없습니다.',
		'git config --global user.name "<이름>"', 'git config --global user.email "<이메일>"')];
}

/** 허브가 받는 가장 낮은 판보다 낮으면 고쳐야 하고, 시험한 판과 다르기만 하면 권하기만 한다. */
function node() {
	const version = process.versions.node;
	const wanted = readFileSync(join(HUB, '.node-version'), 'utf8').trim();
	const lowest = JSON.parse(readFileSync(join(HUB, 'package.json'), 'utf8')).engines.node.replace('>=', '');
	const how = `pnpm runtime set node ${wanted} -g`;
	if (!atLeast(version, lowest)) return new Missing(`Node ${version}은 판이 낮습니다. ${wanted}을 씁니다.`, how);
	return version === wanted ? new Ready('Node ' + version)
		: new Optional(`Node ${version}입니다. 허브는 ${wanted}에서만 시험하므로 맞추기를 권합니다.`, how);
}

/** 허브는 떠 있는 동안에도 내용 폴더의 의존성을 pnpm 으로 설치한다. */
function pnpm() {
	const version = read('pnpm', '--version');
	return version ? new Ready('pnpm ' + version)
		: new Missing('pnpm이 없습니다. 방금 설치했으면 터미널을 새로 엽니다.', 'curl -fsSL https://get.pnpm.io/install.sh | sh -');
}

/** 영상을 들일 때 쓰는 두 프로그램을 본다. */
function ffmpeg() {
	return read('ffmpeg', '-version') && read('ffprobe', '-version') ? new Ready('ffmpeg')
		: new Optional('ffmpeg가 없습니다. 영상을 넣을 때만 필요합니다.', install('ffmpeg'));
}

/** pnpm 은 마지막 설치에 쓴 잠금 파일의 사본을 남긴다. 허브를 새로 받은 뒤 설치를 빠뜨렸는지 그 사본으로 본다. */
function dependencies() {
	const used = join(HUB, 'node_modules/.pnpm/lock.yaml');
	if (!existsSync(used)) return new Missing('허브의 의존성을 설치하지 않았습니다.', 'pnpm install');
	return readFileSync(used).equals(readFileSync(join(HUB, 'pnpm-lock.yaml'))) ? new Ready('허브의 의존성')
		: new Missing('허브를 새로 받은 뒤 의존성을 다시 설치하지 않았습니다.', 'pnpm install', 'pnpm build');
}

/** 경로를 짐작하지 않고 허브가 쓰는 방법 그대로 Chrome을 띄워 본다. */
async function chrome() {
	try {
		const browser = await createRequire(join(HUB, 'package.json'))('playwright').chromium.launch({ channel: 'chrome' });
		const version = browser.version();
		await browser.close();
		return new Ready('Google Chrome ' + version);
	} catch (error) {
		const [reason] = String(error instanceof Error ? error.message : error).split('\n');
		// 이미 있는 Chrome 은 --force 를 붙여야 다시 설치한다.
		return reason.includes('not found')
			? new Missing('Google Chrome이 없습니다. ' + reason, 'pnpm exec playwright install chrome')
			: new Missing('Google Chrome을 띄우지 못했습니다. ' + reason, 'pnpm exec playwright install --force chrome');
	}
}

/** 빌드가 있는지, 받은 커밋보다 먼저 만든 것은 아닌지 본다. */
function build() {
	const at = statSync(join(HUB, 'build/hub.js'), { throwIfNoEntry: false });
	if (!at || !existsSync(join(HUB, 'build/index.js'))) return new Missing('허브를 빌드하지 않았습니다.', 'pnpm build');
	const committed = Number(read('git', '-C', HUB, 'log', '-1', '--format=%ct'));
	return committed * 1000 > at.mtimeMs
		? new Optional('빌드가 받은 코드보다 오래됐습니다.', 'pnpm build') : new Ready('허브의 빌드');
}

/** 떠 있는 허브에 저장할 수 있는지 묻는다. 까닭은 허브가 답한 말을 그대로 옮긴다. @param {string} server */
async function hub(server) {
	const start = ['PRESENTATION_CONTENT=<내용 폴더> HOST=127.0.0.1 PORT=3000 pnpm start', '(여럿이 함께 쓰는 저장소면 맨 앞에 HUB_SYNC_REMOTE=origin 을 더합니다)'];
	const at = ` (${server})`;
	let answer;
	try {
		const response = await fetch(new URL('/api/hub/write-review', server), { signal: AbortSignal.timeout(10_000) });
		answer = response.ok ? await response.json() : null;
	} catch (error) {
		// 허브는 저장이나 검사가 끝난 뒤에 답한다.
		if (error instanceof Error && error.name === 'TimeoutError') {
			return new Missing('10초 안에 답이 없어 저장할 수 있는지 확인하지 못했습니다. 잠시 뒤 다시 점검합니다.' + at);
		}
		if (!(error instanceof SyntaxError)) return new Optional('떠 있는 허브가 없습니다.' + at, ...start);
	}
	const message = String(answer?.message ?? '');
	switch (answer?.state) {
		case 'clean':
			return new Ready('떠 있는 허브에 저장할 수 있습니다.' + at);
		case 'disabled':
			return message.includes('기본 예제')
				? new Optional('떠 있는 허브가 예제를 보고 있어 저장할 수 없습니다. 내 내용 폴더로 다시 띄웁니다.' + at, ...start)
				: new Missing('떠 있는 허브가 읽기 전용입니다. ' + message + at);
		case 'changed':
			return new Missing('내용 폴더의 파일이 허브 밖에서 바뀌어 저장을 멈췄습니다. 허브 화면의 ‘변경 검토’를 눌러 확인합니다.' + at);
		case 'blocked':
			return new Missing('떠 있는 허브가 저장을 멈췄습니다. ' + message + at, 'git -C <내용 폴더> status --short');
		default:
			return new Missing('이 주소에서 허브가 아닌 프로그램이 답합니다. 허브를 다른 포트로 띄웁니다.' + at);
	}
}

/** 앞의 것이 없으면 볼 수 없는 것은 건너뛴다. @param {string} server */
async function inspect(server) {
	if (process.platform === 'win32') {
		return [new Missing('Windows에서는 허브로 저장하거나 발표할 수 없습니다. WSL의 Ubuntu 안에 설치합니다.', 'wsl --install')];
	}
	const installed = dependencies();
	return [
		...git(), pnpm(), node(), ffmpeg(), installed,
		...installed instanceof Missing ? [] : [await chrome()],
		build(), await hub(server)
	];
}

/** 줄의 말머리. @param {Ready | Missing | Optional} found */
const label = (found) => found instanceof Ready ? '  됨    ' : found instanceof Missing ? '  필요  ' : '  선택  ';

/** 허브의 주소로 쓸 수 있는지 본다. `http://` 를 빠뜨린 주소를 허브가 없는 것으로 잘못 알리지 않는다. @param {string} text */
function address(text) {
	try {
		return /^https?:$/.test(new URL(text).protocol);
	} catch {
		return false;
	}
}

const args = process.argv.slice(2);
const given = args[0] === '--server' && args.length === 2 ? args[1] : args.length ? null : process.env.HUB_SERVER || 'http://127.0.0.1:3000';
if (given === null || !address(given)) {
	console.error('사용법: node scripts/setup/check.mjs [--server <주소>]');
	process.exitCode = 2;
} else {
	const found = await inspect(given);
	for (const one of found) {
		console.log(label(one) + one.text);
		for (const step of one instanceof Ready ? [] : one.how) console.log('          ' + step);
	}
	const missing = found.filter((one) => one instanceof Missing).length;
	console.log(missing ? `\n‘필요’가 ${missing}개 있습니다. 위에서부터 해결하고 다시 실행합니다.` : '\n필요한 것을 모두 갖췄습니다.');
	process.exitCode = missing ? 1 : 0;
}
