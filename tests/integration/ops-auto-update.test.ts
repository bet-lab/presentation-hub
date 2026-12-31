import { execFile, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, readlink, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { delimiter, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, it, onTestFinished } from 'vitest';
import { HUB, tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { fakeCommands } from '../helpers/ops.ts';
import { readHubUpdate } from '../../src/slices/hub-shell/hub-update.wire.ts';

// 자동 갱신의 한 회차를 진짜 Git 원격과 가짜 설치·빌드·gh·launchctl 로 돈다. 실제 빌드와 재시작은 발표용 Mac 에서 본다.
// 가짜 빌드는 산출물에 그 커밋을 적는다. 가짜 install.sh 는 띄운 빌드와 받은 인자를 적으며, 홈의 broken 에 `<이름>@<커밋>` 이 있으면
// 실패하고 slow 가 있으면 그 파일이 없어질 때까지 끝나지 않는다. intruder 가 있으면 끝날 때 거기 적힌 pid 가 잠금을 가져간다.

const INSTALL = `#!/bin/sh
case "$*" in *--check) [ ! -e "$HOME/unready" ] || { echo 'Serve 를 읽지 못했다' >&2; exit 1; }; exit 0 ;; esac
name=$2
lock="$HOME/Library/Application Support/presentation-hub/$name/.lock"
[ "$(readlink "$lock")" = "$HUB_LOCK_OWNER" ] || exit 1
commit=$(cat "$(dirname "$0")/../../build/index.js")
printf '%s %s proof=%s\\n' "$commit" "$*" "\${HUB_WRITER_HOOK_PROOF-}" >> "$HOME/installs"
while [ -e "$HOME/slow" ]; do sleep 0.1; done
[ ! -e "$HOME/withdraw" ] || rm "$HOME/withdraw" "$HOME/Library/LaunchAgents/dev.presentation-hub.$name.plist"
[ ! -e "$HOME/intruder" ] || { rm "$lock"; ln -s "$(cat "$HOME/intruder")" "$lock"; }
! grep -qx "$name@$commit" "$HOME/broken" 2>/dev/null
`;

const PNPM = `echo "$1 proof=\${HUB_WRITER_HOOK_PROOF-}" >> "$HOME/pnpm"
[ "$1" = build ] || exit 0
commit=$(git rev-parse HEAD)
! grep -qx "$commit" "$HOME/unbuildable" 2>/dev/null || exit 1
mkdir -p build && printf %s "$commit" > build/index.js`;

const GREEN = 'check success\ne2e-chrome success\ne2e-webkit -';
const IDLE = { answering: 0, writing: 0, watching: 0, idleSeconds: 3600, talkSeconds: null };
const LIMIT = 'INSTALL_MS = 5 * 60_000;';

/** 기기의 시각이 hour 시가 되는 시간대. 회차가 도는 실제 시각에 시험의 결과가 기대지 않게 한다 */
function zoneAt(hour: number): string {
	const ahead = (hour - new Date().getUTCHours() + 24) % 24;
	// POSIX 표기는 부호가 거꾸로다. UTC+14 를 넘는 시간대는 없으므로 넘으면 뒤로 센다
	return ahead <= 12 ? `HUB-${ahead}` : `HUB+${24 - ahead}`;
}

/** 아무도 듣지 않는 포트. 꺼진 허브를 흉내 낸다 */
async function closedPort(): Promise<string> {
	const server = createServer();
	await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
	const { port } = server.address() as AddressInfo;
	await new Promise((done) => server.close(done));
	return String(port);
}

/** limit 을 주면 설치의 시간 제한을 그만큼(밀리초)으로 줄인다 */
async function device(limit?: number) {
	const tmp = await tempDir('ph-auto-update-');
	onTestFinished(tmp.cleanup);
	const home = join(tmp.dir, 'home');
	const bin = join(tmp.dir, 'bin');
	const agents = join(home, 'Library/LaunchAgents');
	const support = join(home, 'Library/Application Support/presentation-hub');
	for (const dir of [bin, agents, support, join(home, 'checks')]) await mkdir(dir, { recursive: true });
	await fakeCommands(bin, {
		plutil: 'for file; do :; done; cat "$file"',
		osascript: 'for text; do :; done; echo "$text" >> "$HOME/notices"',
		launchctl: 'echo "$*" >> "$HOME/launchctl"',
		pnpm: PNPM,
		gh: 'case "$1" in auth) exit 0 ;; esac; commit=${2#*/commits/}; cat "$HOME/checks/${commit%%/*}" 2>/dev/null || :'
	});

	// 다른 기기가 머지하는 원격과, 허브 서비스가 가리키는 체크아웃
	const origin = join(tmp.dir, 'origin');
	await mkdir(join(origin, 'ops/macos'), { recursive: true });
	const source = await readFile(join(HUB, 'ops/macos/auto-update.mjs'), 'utf8');
	expect(source).toContain(LIMIT);
	await writeFile(join(origin, 'ops/macos/auto-update.mjs'), limit === undefined ? source : source.replace(LIMIT, `INSTALL_MS = ${limit};`));
	await writeFile(join(origin, 'ops/macos/install.sh'), INSTALL, { mode: 0o755 });
	await mkdir(join(origin, 'ops/shared'));
	await copyFile(join(HUB, 'ops/shared/update-status.mjs'), join(origin, 'ops/shared/update-status.mjs'));
	await writeFile(join(origin, '.node-version'), process.versions.node + '\n');
	await writeFile(join(origin, '.gitignore'), '/build\n');
	const remote = gitIn(origin);
	await remote('init', '--quiet', '-b', 'main');
	const commit = async (file: string, text: string): Promise<string> => {
		await writeFile(join(origin, file), text);
		await remote('add', '.');
		await remote('-c', 'user.name=Hub', '-c', 'user.email=hub@example.invalid', 'commit', '--quiet', '-m', file);
		return (await remote('rev-parse', 'HEAD')).trim();
	};
	const first = await commit('deck.txt', 'first');
	const checkout = join(tmp.dir, 'checkout');
	await gitIn(tmp.dir)('clone', '--quiet', origin, checkout);
	await mkdir(join(checkout, 'build'));
	await writeFile(join(checkout, 'build/index.js'), first);

	/** 새 판을 머지한다. 판정을 주지 않으면 아직 돌고 있는 것이다 */
	const merge = async (text: string, checks = GREEN, file = 'deck.txt'): Promise<string> => {
		const at = await commit(file, text);
		await writeFile(join(home, 'checks', at), checks + '\n');
		return at;
	};

	/** 허브 서비스 하나. answer 를 바꾸면 쓰는 상태가 바뀐다 */
	const service = async (name: string, env: Record<string, string> = {}, root = checkout) => {
		const hub = { answer: (): unknown => IDLE, port: 0 };
		const server = createHttpServer((request, response) => {
			const answer = request.url === '/activity.json' ? hub.answer() : null;
			response.statusCode = answer === null ? 404 : answer === 'broken' ? 500 : 200;
			response.end(JSON.stringify(answer));
		});
		await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
		onTestFinished(() => { server.close(); });
		hub.port = (server.address() as AddressInfo).port;
		await writeFile(join(agents, `dev.presentation-hub.${name}.plist`), JSON.stringify({
			WorkingDirectory: root,
			EnvironmentVariables: { PORT: String(hub.port), PRESENTATION_CONTENT: '/content/' + name, HUB_DATA_DIR: join(support, name, 'data'), ...env }
		}));
		await mkdir(join(support, name), { recursive: true });
		await writeFile(join(support, name, 'service.json'), JSON.stringify({ name, port: hub.port, httpsPort: 18002 }));
		return hub;
	};

	const start = (args = ['run'], hour = 12) => {
		const env = { ...process.env, HOME: home, PATH: bin + delimiter + process.env.PATH, TZ: zoneAt(hour), HUB_WRITER_HOOK_PROOF: 'shell' };
		const { promise: done, resolve } = Promise.withResolvers<{ status: number; output: string }>();
		const child = execFile(process.execPath, [join(checkout, 'ops/macos/auto-update.mjs'), ...args], { env }, (error, stdout, stderr) => {
			resolve({ status: error ? Number(error.code) : 0, output: stdout + stderr });
		});
		return { child, done };
	};
	const run = (args?: string[], hour?: number) => start(args, hour).done;
	const lines = async (file: string): Promise<string[]> =>
		(await readFile(join(home, file), 'utf8').catch(() => '')).split('\n').filter(Boolean);
	/** 설치가 돈 차례. `<이름>@<띄운 빌드의 커밋>` 이다 */
	const installs = async () => (await lines('installs')).map((line) => /--name (\S+)/.exec(line)?.[1] + '@' + line.slice(0, 40));
	const builds = async () => (await lines('pnpm')).filter((line) => line.startsWith('build')).length;
	/** 체크아웃의 커밋과 거기 놓인 빌드의 커밋 */
	const placed = async () => [(await gitIn(checkout)('rev-parse', 'HEAD')).trim(), await readFile(join(checkout, 'build/index.js'), 'utf8')];
	const locks = async () => (await Promise.all((await readdir(support)).map(async (name) =>
		(await readdir(join(support, name))).includes('.lock') ? [name] : []))).flat();
	const state = async () => JSON.parse(await readFile(join(support, '.auto-update/state.json'), 'utf8')) as { installed: Record<string, string | null> };
	/** 허브의 화면이 읽는 마지막 결과. 읽는 쪽의 꼴로 푼다. 자동 갱신을 켠 기기에만 남는다 */
	const noted = async (name: string) => {
		const text = await readFile(join(support, name, 'data/update.json'), 'utf8').catch(() => null);
		if (text === null) return null;
		expect(text).not.toMatch(/\/|오류|error/i);
		return readHubUpdate(JSON.parse(text));
	};
	const enable = () => writeFile(join(agents, 'dev.presentation-hub-update.plist'), '{}');
	const mark = (file: string, text = '') => writeFile(join(home, file), text + '\n');
	const unmark = (file: string) => rm(join(home, file));
	return { home, agents, support, checkout, first, merge, service, start, run, lines, installs, builds, placed, locks, state, noted, enable, mark, unmark };
}
type Device = Awaited<ReturnType<typeof device>>;

it('통과한 새 판을 서비스마다 설치된 설정 그대로 한 번씩 올리고, 다시 돌면 아무것도 하지 않는다', async () => {
	const d = await device();
	const content = await d.service('content', { HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: '/media', HUB_WRITER_HOOK_PROOF: 'opaque' });
	const live = await d.service('live');
	await d.service('poc', {}, d.home);
	const next = await d.merge('next');
	const result = await d.run();
	expect(result.status, result.output).toBe(0);
	expect(result.output).not.toContain('opaque');
	expect(await d.placed()).toEqual([next, next]);
	const common = (name: string, port: number) => `${next} --name ${name} --port ${port} --https-port 18002 --checkout ${d.checkout} --content /content/${name}`;
	expect((await d.lines('installs')).map((line) => line.replace(/--checkout \S+/, '--checkout ' + d.checkout))).toEqual([
		`${common('content', content.port)} --sync-remote origin --media-store /media --built proof=opaque`, `${common('live', live.port)} --built proof=`
	]);
	// 훅 진단값은 빌드에 넘기지 않는다
	expect(new Set(await d.lines('pnpm'))).toEqual(new Set(['install proof=', 'build proof=']));
	// 미리 빌드한 작업 폴더와 앞 빌드를 남기지 않는다
	expect((await gitIn(d.checkout)('worktree', 'list')).trim().split('\n')).toHaveLength(1);
	expect((await readdir(join(d.checkout, '.git'))).filter((name) => name.startsWith('hub-'))).toEqual([]);
	expect(await d.locks()).toEqual([]);
	expect((await d.run()).status).toBe(0);
	expect(await d.installs()).toHaveLength(2);
	expect(await d.lines('notices')).toEqual([]);
});

it('판정이 끝나지 않았거나 실패한 판은 건너뛰고 통과한 가장 새 판을 올린다', async () => {
	const d = await device();
	await d.service('live');
	await d.merge('older');
	const good = await d.merge('good');
	await d.merge('red', 'check success\ne2e-chrome failure');
	await d.merge('running', 'check -\ne2e-chrome success');
	await d.merge('fresh', '');
	expect((await d.run()).status).toBe(0);
	expect(await d.installs()).toEqual(['live@' + good]);
});

it('사람이 체크아웃만 앞서 옮긴 판도 검사를 통과해야 올린다', async () => {
	const d = await device();
	await d.service('live');
	expect((await d.run()).status).toBe(0);
	const red = await d.merge('red', 'check failure\ne2e-chrome success');
	await gitIn(d.checkout)('pull', '--quiet', '--ff-only');
	expect((await d.run()).status).toBe(0);
	expect(await d.installs()).toEqual([]);
	await d.mark('checks/' + red, GREEN);
	expect((await d.run()).status).toBe(0);
	expect(await d.installs()).toEqual(['live@' + red]);
});

it.each([
	{ why: '화면이 열려 있다', answer: { ...IDLE, watching: 1 } },
	{ why: '방금 저장했다', answer: { ...IDLE, idleSeconds: 599 } },
	{ why: '발표 화면을 연 지 얼마 되지 않았다', answer: { ...IDLE, talkSeconds: 4 * 3600 - 1 } },
	{ why: '이 물음에 답하지 못하는 옛 판이다', answer: null }
])('$why: 다른 서비스가 비어도 빌드하지 않고 모두 미루고, 새벽 네 시에 올린다', async ({ answer }) => {
	const d = await device();
	await d.service('content');
	(await d.service('live')).answer = () => answer;
	const next = await d.merge('next');
	const waiting = await d.run();
	expect(waiting.status, waiting.output).toBe(0);
	expect(waiting.output).toContain('미룬다: live');
	expect(await d.placed()).toEqual([d.first, d.first]);
	expect(await d.builds()).toBe(0);
	expect((await d.run(['run'], 4)).status).toBe(0);
	expect(await d.installs()).toEqual(['content@' + next, 'live@' + next]);
});

it.each([
	{ args: ['run'], hour: 4, busy: { ...IDLE, answering: 1 }, said: '저장하는 중이다' },
	{ args: ['run', '--now'], hour: 12, busy: { ...IDLE, writing: 1 }, said: '저장하는 중이다' },
	{ args: ['run'], hour: 4, busy: 'broken', said: '쓰는지 알 수 없다' }
])('저장하는 중이거나 알 수 없으면 $hour 시의 $args 도 끊지 않고 미룬다', async ({ args, hour, busy, said }) => {
	const d = await device();
	const live = await d.service('live');
	live.answer = () => busy;
	const next = await d.merge('next');
	expect((await d.run(args, hour)).output).toContain(said);
	expect(await d.installs()).toEqual([]);
	// 곧 끝나는 요청은 그 회차에서 기다린다
	let asked = 0;
	live.answer = () => ({ ...IDLE, answering: (asked += 1) > 2 ? 0 : 1 });
	expect((await d.run(args, hour)).status).toBe(0);
	expect(await d.installs()).toEqual(['live@' + next]);
});

it('화면이 열려 있어도 --now 로 바로 올리고, 꺼진 서비스는 기다리지 않는다', async () => {
	const d = await device();
	(await d.service('live')).answer = () => ({ ...IDLE, watching: 1 });
	const next = await d.merge('next');
	expect((await d.run(['run', '--now'])).status).toBe(0);
	expect(await d.installs()).toEqual(['live@' + next]);
	await d.service('live', { PORT: await closedPort() });
	const last = await d.merge('last');
	expect((await d.run()).status).toBe(0);
	expect((await d.installs()).at(-1)).toBe('live@' + last);
});

it('빌드하는 사이에 누가 화면을 열면 도는 빌드를 두고 미루고, 비면 다시 빌드하지 않고 올린다', async () => {
	const d = await device();
	const live = await d.service('live');
	live.answer = () => existsSync(join(d.home, 'pnpm')) ? { ...IDLE, watching: 1 } : IDLE;
	const next = await d.merge('next');
	const waiting = await d.run();
	expect(waiting.status, waiting.output).toBe(0);
	expect(waiting.output).toContain('화면이 열려 있다');
	expect(await d.builds()).toBe(1);
	expect(await d.placed()).toEqual([d.first, d.first]);
	live.answer = () => IDLE;
	expect((await d.run()).status).toBe(0);
	expect(await d.installs()).toEqual(['live@' + next]);
	expect(await d.builds()).toBe(1);
});

it.each(['unbuildable', 'unready'])('새 판을 준비하지 못하면(%s) 도는 허브를 건드리지 않고, 한 시간 안에는 다시 해 보지 않는다', async (file) => {
	const d = await device();
	await d.service('live');
	const bad = await d.merge('bad');
	await d.mark(file, bad);
	const failed = await d.run();
	expect(failed.status, failed.output).toBe(1);
	expect(await d.placed()).toEqual([d.first, d.first]);
	expect(await d.installs()).toEqual([]);
	expect(await d.lines('notices')).toEqual([`새 판 ${bad.slice(0, 8)} 을 준비하지 못했다. 허브는 지금 판으로 계속 돈다`]);
	expect((await d.run()).status).toBe(0);
	expect(await d.builds()).toBe(1);
	await d.unmark(file);
	const fixed = await d.merge('fixed');
	expect((await d.run()).status).toBe(0);
	expect(await d.installs()).toEqual(['live@' + fixed]);
});

it('둘째 서비스에서 실패하면 모두 앞 빌드로 되돌려 다시 띄우고 한 번 알린 뒤, 다음 판이 오면 올린다', async () => {
	const d = await device();
	await d.service('content');
	await d.service('live');
	const bad = await d.merge('bad');
	await d.mark('broken', 'live@' + bad);
	// 사람이 직접 고친 파일은 되돌릴 때도 남는다
	await writeFile(join(d.checkout, 'note.txt'), 'mine');
	await writeFile(join(d.checkout, '.gitignore'), '/build\n/mine\n');
	const failed = await d.run();
	expect(failed.status, failed.output).toBe(1);
	expect(await d.placed()).toEqual([d.first, d.first]);
	expect(await d.installs()).toEqual(['content@' + bad, 'live@' + bad, 'content@' + d.first, 'live@' + d.first]);
	expect(await readFile(join(d.checkout, 'note.txt'), 'utf8')).toBe('mine');
	expect(await readFile(join(d.checkout, '.gitignore'), 'utf8')).toContain('/mine');
	expect(await d.lines('notices')).toEqual([`새 판 ${bad.slice(0, 8)} 을 설치하지 못해 앞 판으로 되돌렸다`]);
	// 같은 판을 5분마다 다시 해 보지 않는다
	expect((await d.run()).status).toBe(0);
	expect(await d.installs()).toHaveLength(4);
	const fixed = await d.merge('fixed');
	expect((await d.run()).status).toBe(0);
	expect((await d.installs()).slice(4)).toEqual(['content@' + fixed, 'live@' + fixed]);
	expect(await d.lines('notices')).toHaveLength(1);
});

it('되돌리다 한 서비스가 뜨지 않아도 나머지는 살리고, 그 서비스는 다음 회차에 다시 띄운다', async () => {
	const d = await device();
	await d.service('content', { PORT: await closedPort() });
	await d.service('live');
	const bad = await d.merge('bad');
	await d.mark('broken', `live@${bad}\ncontent@${d.first}`);
	const failed = await d.run();
	expect(failed.status).toBe(1);
	expect(failed.output).toContain('content 허브를 되살리지 못했다');
	expect((await d.installs()).slice(2)).toEqual(['content@' + d.first, 'live@' + d.first]);
	await d.unmark('broken');
	expect((await d.run()).status).toBe(0);
	expect((await d.installs()).slice(4)).toEqual(['content@' + d.first]);
	expect(await d.placed()).toEqual([d.first, d.first]);
});

it('바꿔 끼우다 강제로 끝나면, 남은 설치가 끝난 뒤의 회차가 앞 판으로 되돌리고 이어서 올린다', async () => {
	const d = await device();
	await d.service('content');
	await d.service('live');
	const next = await d.merge('next');
	await d.mark('slow');
	const cut = d.start();
	await expect.poll(d.installs, { timeout: 20_000 }).toEqual(['content@' + next]);
	// 남은 설치가 출력을 쥐고 있어, 출력이 닫히는 것이 아니라 회차가 끝난 것을 기다린다
	const ended = once(cut.child, 'exit');
	cut.child.kill('SIGKILL');
	await ended;
	expect((await d.run()).output).toContain('아직 돌고 있다');
	expect(await d.installs()).toHaveLength(1);
	// 남은 설치가 도는 동안에는 손으로 돌린 설치와 걷기도 그 잠금을 치우지 못한다
	const lock = spawnSync('bash', ['-c', '. "$1"; take_lock "$2"', 'install', join(HUB, 'ops/shared/common.sh'), join(d.support, 'content')], { encoding: 'utf8' });
	expect(lock.stderr).toContain('돌고 있다');
	await d.unmark('slow');
	await sleep(500);
	const recovered = await d.run();
	expect(recovered.status, recovered.output).toBe(0);
	expect((await d.installs()).slice(1)).toEqual(['content@' + d.first, 'live@' + d.first, 'content@' + next, 'live@' + next]);
	expect(await d.placed()).toEqual([next, next]);
});

it('설치가 시간을 넘기면 자식까지 끝낸 뒤 앞 판으로 되돌린다', async () => {
	const d = await device(4000);
	await d.service('live');
	const next = await d.merge('next');
	await d.mark('slow');
	const cut = d.start();
	await expect.poll(d.installs, { timeout: 30_000 }).toHaveLength(2);
	await d.unmark('slow');
	const result = await cut.done;
	expect(result.status, result.output).toBe(1);
	expect(await d.installs()).toEqual(['live@' + next, 'live@' + d.first]);
	expect(await d.placed()).toEqual([d.first, d.first]);
	expect(await d.locks()).toEqual([]);
});

it('의존성을 맞추는 사이에 누가 화면을 열면, 다시 띄우지 않고 체크아웃만 되돌려 미룬다', async () => {
	const d = await device();
	const live = await d.service('live');
	const next = await d.merge('next');
	// 셋째 물음이 빌드를 놓기 직전이다
	let asked = 0;
	live.answer = () => (asked += 1) === 3 ? { ...IDLE, watching: 1 } : IDLE;
	const waiting = await d.run();
	expect(waiting.status, waiting.output).toBe(0);
	expect(waiting.output).toContain('화면이 열려 있다');
	expect(await d.placed()).toEqual([d.first, d.first]);
	expect(await d.installs()).toEqual([]);
	expect((await d.run()).status).toBe(0);
	expect(await d.installs()).toEqual(['live@' + next]);
	expect(await d.builds()).toBe(1);
});

it('서비스 잠금만 쥔 채 강제로 끝나도 다음 회차가 남은 잠금을 거두고 올린다', async () => {
	const d = await device();
	const live = await d.service('live');
	const next = await d.merge('next');
	let asked = 0;
	const held = Promise.withResolvers<void>();
	live.answer = () => {
		if ((asked += 1) < 2) return IDLE;
		held.resolve();
		return { ...IDLE, answering: 1 };
	};
	const cut = d.start();
	await held.promise;
	const ended = once(cut.child, 'exit');
	cut.child.kill('SIGKILL');
	await ended;
	expect(await d.locks()).toEqual(['live']);
	live.answer = () => IDLE;
	expect((await d.run()).status).toBe(0);
	expect(await d.installs()).toEqual(['live@' + next]);
	expect(await d.locks()).toEqual([]);
});

it('설치 사이에 손으로 돌린 설치가 잠금을 가져가면 체크아웃을 건드리지 않고 멈췄다가, 그 설치가 끝난 뒤 이어서 올린다', async () => {
	const d = await device();
	await d.service('content');
	await d.service('live');
	const next = await d.merge('next');
	const installing = execFile(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'install.sh']);
	onTestFinished(() => { installing.kill(); });
	await d.mark('intruder', String(installing.pid));
	const stopped = await d.run();
	expect(stopped.status).toBe(1);
	expect(stopped.output).toContain('다른 설치가 끼어들었다');
	expect(await d.installs()).toEqual(['content@' + next]);
	expect(await d.placed()).toEqual([next, next]);
	expect(await readlink(join(d.support, 'content/.lock'))).toBe(String(installing.pid));
	expect((await d.run()).output).toContain('아직 되돌리지 않는다');
	await d.unmark('intruder');
	const ended = once(installing, 'exit');
	installing.kill();
	await ended;
	const resumed = await d.run();
	expect(resumed.status, resumed.output).toBe(0);
	expect((await d.installs()).slice(-2)).toEqual(['content@' + next, 'live@' + next]);
	expect(await d.placed()).toEqual([next, next]);
	expect(await d.locks()).toEqual([]);
});

it('체크아웃만 앞서 옮긴 판을 설치하지 못하면 앞 빌드로 되돌리고, 그 판이 돈다고 적지 않는다', async () => {
	const d = await device();
	await d.service('live');
	expect((await d.run()).status).toBe(0);
	const bad = await d.merge('bad');
	await gitIn(d.checkout)('pull', '--quiet', '--ff-only');
	await d.mark('broken', 'live@' + bad);
	expect((await d.run()).status).toBe(1);
	expect(await d.placed()).toEqual([bad, d.first]);
	expect(await d.installs()).toEqual(['live@' + bad, 'live@' + d.first]);
	expect((await d.state()).installed).toEqual({ live: d.first });
	expect((await stat(join(d.support, '.auto-update/state.json'))).mode & 0o777).toBe(0o600);
});

it('설치가 멈추며 서비스 정의를 지웠어도 앞 판을 되살린다', async () => {
	const d = await device();
	await d.service('live');
	const bad = await d.merge('bad');
	await d.mark('broken', 'live@' + bad);
	await d.mark('withdraw');
	expect((await d.run()).status).toBe(1);
	expect(await d.installs()).toEqual(['live@' + bad, 'live@' + d.first]);
});

it('끄기는 도는 갱신이 끝나기를 기다린다', async () => {
	const d = await device();
	await d.service('live');
	const next = await d.merge('next');
	await d.mark('slow');
	const round = d.start();
	await expect.poll(d.installs, { timeout: 20_000 }).toHaveLength(1);
	const off = d.start(['off']);
	await sleep(1500);
	expect(await d.lines('launchctl')).toEqual([]);
	await d.unmark('slow');
	expect((await round.done).status).toBe(0);
	const stopped = await off.done;
	expect(stopped.status, stopped.output).toBe(0);
	expect(stopped.output).toContain('갱신하는 중이다');
	expect(await d.placed()).toEqual([next, next]);
});

it.each([
	{ why: '다른 브랜치', break: (d: Device) => gitIn(d.checkout)('switch', '--quiet', '-c', 'try'), said: 'main 브랜치가 아니라' },
	{ why: '직접 고친 파일이 겹침', break: (d: Device) => writeFile(join(d.checkout, 'deck.txt'), 'mine'), said: '직접 고친 파일이 새 판과 겹쳐' },
	{ why: '커밋하지 않은 스테이징', break: async (d: Device) => { await d.mark('../checkout/staged.txt'); await gitIn(d.checkout)('add', 'staged.txt'); }, said: '스테이징이 있어' },
	{ why: '원격에 없는 커밋', break: (d: Device) => gitIn(d.checkout)('-c', 'user.name=a', '-c', 'user.email=a@example.invalid', 'commit', '--quiet', '--allow-empty', '-m', 'mine'), said: '원격 main 에 없는 커밋' }
])('체크아웃을 그대로 두고 한 번만 알린다: $why', async ({ break: spoil, said }) => {
	const d = await device();
	await d.service('live');
	await d.merge('next');
	await spoil(d);
	const before = await d.placed();
	for (let turn = 0; turn < 2; turn += 1) expect((await d.run()).status).toBe(1);
	expect(await d.placed()).toEqual(before);
	expect(await d.installs()).toEqual([]);
	const notices = await d.lines('notices');
	expect(notices).toHaveLength(1);
	expect(notices[0]).toContain(said);
});

it('Git 이 무시하던 내 파일을 새 판이 덮지 않는다', async () => {
	const d = await device();
	await d.service('live');
	await writeFile(join(d.checkout, '.git/info/exclude'), 'mine.txt\n');
	await writeFile(join(d.checkout, 'mine.txt'), 'mine');
	await d.merge('theirs', GREEN, 'mine.txt');
	expect((await d.run()).status).toBe(1);
	expect(await readFile(join(d.checkout, 'mine.txt'), 'utf8')).toBe('mine');
	expect(await d.placed()).toEqual([d.first, d.first]);
});

it('새 판이 다른 Node 를 요구하면 옮기지 않고 알린다', async () => {
	const d = await device();
	await d.service('live');
	await d.merge('1.2.3\n', GREEN, '.node-version');
	expect((await d.run()).status).toBe(1);
	expect(await d.placed()).toEqual([d.first, d.first]);
	expect((await d.lines('notices'))[0]).toContain('Node 1.2.3 이 필요하다');
});

it('손으로 돌린 설치가 끝나지 않았거나 원격에 닿지 못하면 알리지 않고 다음 회차를 기다린다', async () => {
	const d = await device();
	await d.service('content');
	await d.service('live');
	await d.merge('next');
	const installing = execFile(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'install.sh']);
	onTestFinished(() => { installing.kill(); });
	const lock = join(d.support, 'live/.lock');
	await symlink(String(installing.pid), lock);
	expect((await d.run()).output).toContain('다른 설치가 돌고 있다');
	// 남의 잠금은 두고 제가 잡은 것만 푼다
	expect(await d.locks()).toEqual(['live']);
	expect(await readlink(lock)).toBe(String(installing.pid));
	expect(await d.placed()).toEqual([d.first, d.first]);
	await gitIn(d.checkout)('remote', 'set-url', 'origin', join(d.home, 'gone'));
	const offline = await d.run();
	expect(offline.status).toBe(0);
	expect(offline.output).toContain('원격에 닿지 못했다');
	expect(await d.installs()).toEqual([]);
	expect(await d.lines('notices')).toEqual([]);
});

it('켜 둔 기기에서는 회차마다 결과와 정해 둔 까닭을 서비스마다 남기고, 끄면 치운다', async () => {
	const d = await device();
	const [content, live] = [await d.service('content'), await d.service('live')];
	await d.run();
	expect(await d.noted('live')).toBeNull();
	await d.enable();
	await d.run();
	expect(await d.noted('live')).toMatchObject({ result: 'current', target: d.first });

	const slow = await d.merge('checking', 'check success');
	await d.run();
	const waiting = await d.noted('live');
	expect(waiting).toMatchObject({ result: 'waiting', reason: 'checks', target: slow });
	// 끝난 검사 가운데 실패가 있으면 기다리는 중이라고 하지 않는다
	const red = await d.merge('red', 'check failure\ne2e-chrome -');
	await d.run();
	expect(await d.noted('live')).toMatchObject({ result: 'waiting', reason: 'checks-failed', target: red });
	const next = await d.merge('next');
	content.answer = () => 'broken';
	await d.run();
	expect(await d.noted('live')).toMatchObject({ result: 'waiting', reason: 'no-answer', target: next });
	content.answer = () => ({ ...IDLE, watching: 1 });
	await d.run();
	expect(await d.noted('live')).toMatchObject({ result: 'waiting', reason: 'in-use', target: next, since: waiting && 'since' in waiting ? waiting.since : '' });
	content.answer = live.answer;
	await d.run();
	for (const name of ['content', 'live']) expect(await d.noted(name)).toMatchObject({ result: 'updated', target: next });

	const bad = await d.merge('bad');
	await d.mark('unbuildable', bad);
	await d.run();
	const failed = await d.noted('live');
	expect(failed).toMatchObject({ result: 'failed', reason: 'build', target: bad });
	// 한 시간 안에는 다시 빌드하지 않고 앞서 적은 까닭을 지킨다
	await d.run();
	expect(await d.noted('live')).toEqual({ ...failed, checkedAt: expect.any(String) });
	await d.unmark('unbuildable');
	const broken = await d.merge('broken');
	await d.mark('broken', `live@${broken}`);
	await d.run();
	expect(await d.noted('content')).toMatchObject({ result: 'failed', reason: 'rolled-back', target: broken });
	const origin = (await gitIn(d.checkout)('remote', 'get-url', 'origin')).trim();
	await gitIn(d.checkout)('remote', 'set-url', 'origin', join(d.home, 'gone'));
	await d.run();
	expect(await d.noted('live')).toMatchObject({ result: 'waiting', reason: 'offline' });
	// 원격에 닿지 못한 회차가 끼어도 되돌린 까닭이 빌드 실패로 바뀌지 않는다
	await gitIn(d.checkout)('remote', 'set-url', 'origin', origin);
	await d.run();
	expect(await d.noted('live')).toMatchObject({ result: 'failed', reason: 'rolled-back', target: broken });
	expect((await d.run(['off'])).status).toBe(0);
	for (const name of ['content', 'live']) expect(await d.noted(name)).toBeNull();
});

it('켜면 5분마다 도는 정의를 걸고, 끄면 그 정의만 지운다', async () => {
	const d = await device();
	expect((await d.run(['on'])).output).toContain('허브 서비스가 없다');
	await d.service('live');
	const on = await d.run(['on']);
	expect(on.status, on.output).toBe(0);
	const plist = join(d.agents, 'dev.presentation-hub-update.plist');
	const xml = await readFile(plist, 'utf8');
	expect(xml).toMatch(/<string>run<\/string>/);
	expect(xml).toMatch(/<key>StartInterval<\/key>\s*<integer>300<\/integer>/);
	expect((await d.lines('launchctl')).at(-1)).toBe(`bootstrap gui/${process.getuid?.()} ${plist}`);
	expect((await d.run(['off'])).status).toBe(0);
	expect(existsSync(plist)).toBe(false);
	expect(await readFile(join(d.agents, 'dev.presentation-hub.live.plist'), 'utf8')).toContain('PORT');
});

it('launchd 가 줄 환경에서 GitHub 에 로그인돼 있지 않으면 켜지 않는다', async () => {
	const d = await device();
	await d.service('live');
	// 셸에만 있는 토큰으로 로그인한 기기다
	await fakeCommands(join(d.home, '../bin'), { gh: '[ -n "${TZ-}" ]' });
	const on = await d.run(['on']);
	expect(on.status).toBe(1);
	expect(on.output).toContain('gh 로 이 저장소를 읽지 못했다');
	expect(await d.lines('launchctl')).toEqual([]);
});

it('함께 로그인해 둔 다른 계정의 토큰이 무효여도, 쓰는 계정이 로그인돼 있으면 켠다', async () => {
	const d = await device();
	await d.service('live');
	// gh auth status 는 모든 계정을 보고 하나라도 무효면 실패로 끝난다. gh api 는 쓰는 계정만 쓴다
	await fakeCommands(join(d.home, '../bin'), { gh: '[ "$1" = api ]' });
	const on = await d.run(['on']);
	expect(on.status, on.output).toBe(0);
	expect((await d.lines('launchctl')).at(-1)).toContain('bootstrap');
});
