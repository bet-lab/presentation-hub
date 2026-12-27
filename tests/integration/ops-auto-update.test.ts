import { execFile } from 'node:child_process';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer, type AddressInfo } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { delimiter, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { HUB, tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { fakeCommands } from '../helpers/ops.ts';

// 자동 갱신의 한 회차를 진짜 Git 원격과 가짜 설치·gh·launchctl 로 돈다. 실제 빌드와 재시작은 발표용 Mac 에서 본다.
// 가짜 install.sh 는 받은 인자와 그때의 커밋을 적고, 홈의 broken 에 적힌 커밋이면 실패한다.

const INSTALL = `#!/bin/sh
commit=$(git -C "$(dirname "$0")" rev-parse HEAD)
printf '%s %s proof=%s\\n' "$commit" "$*" "\${HUB_WRITER_HOOK_PROOF-}" >> "$HOME/installs"
! grep -qx "$commit" "$HOME/broken" 2>/dev/null
`;

const IDLE = { active: 0, idleSeconds: 3600, talkSeconds: null };

/** 기기의 시각이 hour 시가 되는 시간대. 회차가 도는 실제 시각에 시험의 결과가 기대지 않게 한다 */
function zoneAt(hour: number): string {
	const ahead = (hour - new Date().getUTCHours() + 24) % 24;
	// POSIX 표기는 부호가 거꾸로다. UTC+14 를 넘는 시간대는 없으므로 넘으면 뒤로 센다
	return ahead <= 12 ? `HUB-${ahead}` : `HUB+${24 - ahead}`;
}

async function device() {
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
		pnpm: '',
		gh: 'case "$1" in auth) exit 0 ;; esac; commit=${2#*/commits/}; echo "${commit%%/*}" >> "$HOME/asked"; cat "$HOME/checks/${commit%%/*}" 2>/dev/null || :'
	});

	// 다른 기기가 머지하는 원격과, 허브 서비스가 가리키는 체크아웃
	const origin = join(tmp.dir, 'origin');
	await mkdir(join(origin, 'ops/macos'), { recursive: true });
	await copyFile(join(HUB, 'ops/macos/auto-update.mjs'), join(origin, 'ops/macos/auto-update.mjs'));
	await writeFile(join(origin, 'ops/macos/install.sh'), INSTALL, { mode: 0o755 });
	await writeFile(join(origin, '.node-version'), process.versions.node + '\n');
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

	/** 새 판을 머지한다. 판정을 주지 않으면 아직 돌고 있는 것이다 */
	const merge = async (text: string, checks = 'check success\ne2e-chrome success\ne2e-webkit -'): Promise<string> => {
		const at = await commit('deck.txt', text);
		await writeFile(join(home, 'checks', at), checks + '\n');
		return at;
	};

	/** 허브 서비스 하나. answer 를 바꾸면 쓰는 상태가 바뀐다 */
	const service = async (name: string, env: Record<string, string> = {}, root = checkout) => {
		const hub = { answer: IDLE as unknown, port: 0 };
		const server = createHttpServer((request, response) => {
			response.statusCode = request.url === '/activity.json' && hub.answer !== null ? 200 : 404;
			response.end(JSON.stringify(hub.answer));
		});
		await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
		onTestFinished(() => { server.close(); });
		hub.port = (server.address() as AddressInfo).port;
		await writeFile(join(agents, `dev.presentation-hub.${name}.plist`), JSON.stringify({
			WorkingDirectory: root, EnvironmentVariables: { PORT: String(hub.port), PRESENTATION_CONTENT: '/content/' + name, ...env }
		}));
		await mkdir(join(support, name), { recursive: true });
		await writeFile(join(support, name, 'service.json'), JSON.stringify({ name, port: hub.port, httpsPort: 18002 }));
		return hub;
	};

	const run = (args = ['run'], hour = 12) => new Promise<{ status: number; output: string }>((done) => {
		const env = { ...process.env, HOME: home, PATH: bin + delimiter + process.env.PATH, TZ: zoneAt(hour), HUB_WRITER_HOOK_PROOF: '' };
		execFile(process.execPath, [join(checkout, 'ops/macos/auto-update.mjs'), ...args], { env }, (error, stdout, stderr) => {
			done({ status: error ? Number(error.code) : 0, output: stdout + stderr });
		});
	});
	const lines = async (file: string): Promise<string[]> =>
		(await readFile(join(home, file), 'utf8').catch(() => '')).split('\n').filter(Boolean);
	/** 설치가 돈 차례. `<이름>@<커밋>` 이다 */
	const installs = async () => (await lines('installs')).map((line) => /--name (\S+)/.exec(line)?.[1] + '@' + line.slice(0, 40));
	const head = async () => (await gitIn(checkout)('rev-parse', 'HEAD')).trim();
	return { home, agents, support, checkout, first, commit, merge, service, run, lines, installs, head };
}

it('통과한 새 판을 서비스마다 설치된 설정 그대로 한 번씩 올리고, 다시 돌면 아무것도 하지 않는다', async () => {
	const d = await device();
	const content = await d.service('content', { HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: '/media', HUB_WRITER_HOOK_PROOF: 'opaque' });
	const live = await d.service('live');
	await d.service('poc', {}, d.home);
	const next = await d.merge('next');
	const result = await d.run();
	expect(result.status, result.output).toBe(0);
	expect(result.output).not.toContain('opaque');
	expect(await d.head()).toBe(next);
	const common = (name: string, port: number) => `${next} --name ${name} --port ${port} --https-port 18002 --checkout ${d.checkout} --content /content/${name}`;
	expect((await d.lines('installs')).map((line) => line.replace(/--checkout \S+/, '--checkout ' + d.checkout))).toEqual([
		`${common('content', content.port)} --sync-remote origin --media-store /media proof=opaque`, `${common('live', live.port)} proof=`
	]);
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
	expect(await d.head()).toBe(good);
	expect(await d.installs()).toEqual(['live@' + good]);
});

it.each([
	{ why: '화면이 열려 있다', answer: { ...IDLE, active: 1 } },
	{ why: '방금 저장했다', answer: { ...IDLE, idleSeconds: 599 } },
	{ why: '발표 화면을 연 지 얼마 되지 않았다', answer: { ...IDLE, talkSeconds: 7199 } },
	{ why: '이 물음에 답하지 못하는 옛 판이다', answer: null }
])('$why: 다른 서비스가 비어도 모두 미루고 새벽 네 시에 올린다', async ({ answer }) => {
	const d = await device();
	await d.service('content');
	(await d.service('live')).answer = answer;
	const next = await d.merge('next');
	const waiting = await d.run();
	expect(waiting.status, waiting.output).toBe(0);
	expect(waiting.output).toContain('미룬다: live');
	expect(await d.head()).toBe(d.first);
	expect(await d.installs()).toEqual([]);
	expect((await d.run(['run'], 4)).status).toBe(0);
	expect(await d.installs()).toEqual(['content@' + next, 'live@' + next]);
});

it('쓰는 중이어도 --now 로 바로 올리고, 꺼진 서비스는 기다리지 않는다', async () => {
	const d = await device();
	const live = await d.service('live');
	live.answer = { ...IDLE, active: 1 };
	const next = await d.merge('next');
	expect((await d.run(['run', '--now'])).status).toBe(0);
	expect(await d.installs()).toEqual(['live@' + next]);

	const closed = createServer();
	await new Promise<void>((done) => closed.listen(0, '127.0.0.1', done));
	const port = String((closed.address() as AddressInfo).port);
	await new Promise((done) => closed.close(done));
	await d.service('live', { PORT: port });
	const last = await d.merge('last');
	expect((await d.run()).status).toBe(0);
	expect((await d.installs()).at(-1)).toBe('live@' + last);
});

it('설치에 실패하면 앞 판으로 되돌려 다시 설치하고 한 번 알린 뒤, 다음 판이 오면 올린다', async () => {
	const d = await device();
	await d.service('content');
	await d.service('live');
	await d.run();
	const bad = await d.merge('bad');
	await writeFile(join(d.home, 'broken'), bad + '\n');
	// 사람이 직접 고친 파일은 되돌릴 때도 남는다
	await writeFile(join(d.checkout, 'note.txt'), 'mine');
	const failed = await d.run();
	expect(failed.status, failed.output).toBe(1);
	expect(await d.head()).toBe(d.first);
	expect((await d.installs()).slice(2)).toEqual(['content@' + bad, 'content@' + d.first]);
	expect(await readFile(join(d.checkout, 'note.txt'), 'utf8')).toBe('mine');
	expect(await d.lines('notices')).toEqual([`새 판 ${bad.slice(0, 8)} 을 설치하지 못해 앞 판으로 되돌렸다`]);
	// 같은 판을 5분마다 다시 해 보지 않는다
	expect((await d.run()).status).toBe(0);
	expect(await d.installs()).toHaveLength(4);
	const fixed = await d.merge('fixed');
	expect((await d.run()).status).toBe(0);
	expect((await d.installs()).slice(4)).toEqual(['content@' + fixed, 'live@' + fixed]);
	expect(await d.lines('notices')).toHaveLength(1);
});

it('둘째 서비스에서 실패하면 이미 올린 서비스도 앞 판으로 되돌린다', async () => {
	const d = await device();
	await d.service('content');
	await d.service('live');
	await d.run();
	const bad = await d.merge('bad');
	// content 를 올린 뒤에만 실패하게 한다
	await fakeCommands(join(d.home, '../bin'), {
		grep: `case "$(tail -1 "$HOME/installs")" in ${bad}*"--name live"*) exit 0 ;; *) exit 1 ;; esac`
	});
	expect((await d.run()).status).toBe(1);
	expect((await d.installs()).slice(2)).toEqual(['content@' + bad, 'live@' + bad, 'content@' + d.first, 'live@' + d.first]);
	expect(await d.head()).toBe(d.first);
});

it.each([
	{ why: '다른 브랜치', break: (d: Device) => gitIn(d.checkout)('switch', '--quiet', '-c', 'try'), said: 'main 브랜치가 아니라' },
	{ why: '직접 고친 파일이 겹침', break: (d: Device) => writeFile(join(d.checkout, 'deck.txt'), 'mine'), said: '직접 고친 파일이 새 판과 겹쳐' },
	{ why: '원격에 없는 커밋', break: (d: Device) => gitIn(d.checkout)('-c', 'user.name=a', '-c', 'user.email=a@example.invalid', 'commit', '--quiet', '--allow-empty', '-m', 'mine'), said: '원격 main 에 없는 커밋' }
])('체크아웃을 그대로 두고 한 번만 알린다: $why', async ({ break: spoil, said }) => {
	const d = await device();
	await d.service('live');
	await d.merge('next');
	await spoil(d);
	const before = await d.head();
	for (let turn = 0; turn < 2; turn += 1) expect((await d.run()).status).toBe(1);
	expect(await d.head()).toBe(before);
	expect(await d.installs()).toEqual([]);
	const notices = await d.lines('notices');
	expect(notices).toHaveLength(1);
	expect(notices[0]).toContain(said);
});

it('새 판이 다른 Node 를 요구하면 옮기지 않고 알린다', async () => {
	const d = await device();
	await d.service('live');
	const next = await d.commit('.node-version', '1.2.3\n');
	await writeFile(join(d.home, 'checks', next), 'check success\ne2e-chrome success\n');
	expect((await d.run()).status).toBe(1);
	expect(await d.head()).toBe(d.first);
	expect((await d.lines('notices'))[0]).toContain('Node 1.2.3 이 필요하다');
});

it('손으로 돌린 설치가 끝나지 않았거나 원격에 닿지 못하면 알리지 않고 다음 회차를 기다린다', async () => {
	const d = await device();
	await d.service('live');
	await d.merge('next');
	await mkdir(join(d.support, 'live/.lock'));
	expect((await d.run()).output).toContain('다른 설치가 돌고 있다');
	await gitIn(d.checkout)('remote', 'set-url', 'origin', join(d.home, 'gone'));
	const offline = await d.run();
	expect(offline.status).toBe(0);
	expect(offline.output).toContain('원격에 닿지 못했다');
	expect(await d.installs()).toEqual([]);
	expect(await d.lines('notices')).toEqual([]);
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
	await expect(readFile(plist)).rejects.toMatchObject({ code: 'ENOENT' });
	expect(await readFile(join(d.agents, 'dev.presentation-hub.live.plist'), 'utf8')).toContain('PORT');
});

type Device = Awaited<ReturnType<typeof device>>;
