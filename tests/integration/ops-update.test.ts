import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { cp, mkdir, readdir, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { installation, settings, TARGET, TIMER, UNIT, UPDATER } from '../helpers/ops-linux.ts';
import { fakeCommands, serving, writeRecord, type Run } from '../helpers/ops.ts';
import { readHubUpdate } from '../../src/slices/hub-shell/hub-update.wire.ts';

// Linux 허브가 스스로 새 판으로 바뀌는 차례(ops/linux/update.sh)를 본다. 원격과 체크아웃은 진짜 Git 저장소이고, 거기 든 허브는
// 덱 목록만 내는 작은 서버다. 업데이트는 타이머가 띄우는 유닛의 명령과 PATH 그대로 부른다. 실제 systemd 와 실제 빌드로 바뀌는
// 것은 docs/checks/hub-service.md 의 절차로 본다.

/** 저장소에 든 허브의 프로그램. 빌드하면 build/index.js 가 된다. 따로 띄워 본 것을 홈의 trials 에 적는다 */
const PROGRAM = `
const { appendFileSync, existsSync, readFileSync } = require('node:fs');
const { HOME, HOST, PORT, PRESENTATION_CONTENT, HUB_DATA_DIR } = process.env;
appendFileSync(HOME + '/trials', JSON.stringify({ pid: process.pid, PORT, PRESENTATION_CONTENT, HUB_DATA_DIR }) + '\\n');
if (existsSync('trial-fails')) throw new Error('뜨다가 멈췄다');
if (existsSync(HOME + '/port-taken')) throw new Error('listen EADDRINUSE: address already in use');
require('node:http').createServer((request, response) => {
	response.end(request.url === '/decks.json' ? readFileSync('decks.json') : '');
}).listen(Number(PORT), HOST);
`;

type Decks = { generation: string | null; decks: { id: string; warnings: { rule: string }[] }[]; unreadable: { id: string }[] };
/** 허브가 /decks.json 에 내는 답 */
const decks = (change: Partial<Decks> = {}): string =>
	JSON.stringify({ generation: 'g', decks: [{ id: 'demo', warnings: [] }], unreadable: [], ...change });

type Files = Record<string, string | null>;
/** 그 파일들로 망가뜨린 것을 되돌리는 커밋의 내용. ops/ 의 파일은 이 저장소의 것으로 되돌린다 */
const undo = (files: Files): Files => Object.fromEntries(Object.keys(files).map((file) =>
	[file, file === 'decks.json' ? decks() : file.startsWith('ops/') ? readFileSync(join(HUB, file), 'utf8') : null]));

const LONG_AGO = { GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z' };

/** 원격의 main 을 따라가는 체크아웃으로 --auto-update 를 켜고 설치한 허브 */
async function updating() {
	const box = await installation();
	const { ts, install, lines } = box;
	const bin = dirname(ts.bin);
	const [remote, hub, content] = [join(bin, 'remote'), join(bin, 'checkouts/hub'), join(bin, 'content')];
	const head = async (folder: string): Promise<string> => (await gitIn(folder)('rev-parse', 'HEAD')).trim();
	/** 원격의 main 에 커밋 하나를 더한다. null 이면 그 파일을 지운다 */
	const publish = async (files: Files): Promise<string> => {
		for (const [file, text] of Object.entries(files)) {
			await mkdir(dirname(join(remote, file)), { recursive: true });
			await (text === null ? rm(join(remote, file)) : writeFile(join(remote, file), text));
		}
		await gitIn(remote)('add', '--all');
		await gitIn(remote)('commit', '--quiet', '-m', Object.keys(files).join(' '));
		return head(remote);
	};

	await mkdir(remote);
	await gitIn(remote)('init', '--quiet', '-b', 'main');
	await cp(join(HUB, 'ops'), join(remote, 'ops'), { recursive: true });
	const first = await publish({
		'.node-version': process.versions.node, '.gitignore': 'build\nnode_modules\n', 'README.md': '', 'examples/content/package.json': '{}',
		'program.cjs': PROGRAM, 'decks.json': decks(), 'scripts/verify-sync-settings.ts': ''
	});
	await mkdir(dirname(hub));
	await gitIn(bin)('clone', '--quiet', remote, hub);
	await mkdir(join(content, 'decks/demo'), { recursive: true });
	await writeFile(join(content, 'decks/demo/deck.json'), '{}');
	await gitIn(content)('init', '--quiet', '-b', 'main');
	await gitIn(content)('remote', 'add', 'origin', content + '.git');
	await gitIn(content)('add', '--all');
	await gitIn(content, LONG_AGO)('commit', '--quiet', '-m', 'content');

	const real = (command: string): string => spawnSync('sh', ['-c', 'command -v ' + command], { encoding: 'utf8' }).stdout.trim();
	await fakeCommands(bin, {
		// 설치 기록에 남는 Git 의 자리. 업데이트가 이 폴더를 PATH 에 넣으므로 다른 가짜 명령도 먼저 찾힌다
		git: `exec '${real('git')}' "$@"`,
		pnpm: `echo "$PWD $1" >> "$HOME/pnpm"
if [ -f "$HOME/during-build" ]; then sh "$HOME/during-build"; fi
if [ "$1" = install ]; then
	mkdir -p node_modules
	if [ -f "$HOME/offline" ]; then echo 'getaddrinfo ENOTFOUND registry.example.test'; exit 1; fi
	if [ -f "$HOME/lockfile" ]; then echo 'ERR_PNPM_OUTDATED_LOCKFILE'; exit 1; fi
	exit
fi
if [ -f build-fails ]; then echo 'program.cjs: 빌드 오류'; exit 1; fi
if [ -f "$HOME/disk-full" ]; then echo 'ENOSPC: no space left on device, write'; exit 1; fi
mkdir -p build && cp program.cjs build/index.js`,
		// 도는 허브의 답. 그때 체크아웃에 든 판을 따른다. 홈의 https 가 실패하면 테일넷의 HTTPS 주소에만 닿지 않는다
		curl: `[ -f "$HOME/running" ] || exit 7
case "$*" in
*https://*) if [ -f "$HOME/https" ]; then sh "$HOME/https" || exit 35; fi ;;
esac
case "$*" in
*/decks.json) [ ! -f "$HOME/no-decks" ] || exit 28; cat '${hub}/decks.json' ;;
*) if [ -f '${hub}/no-answer' ] || [ -f "$HOME/no-answer" ]; then exit 7; fi; echo 200 ;;
esac`,
		// 홈의 cut 에 적힌 이름 바꾸기를 하기 직전에 업데이트를 강제로 끝낸다
		mv: `if [ "$*" = "$(cat "$HOME/cut" 2>/dev/null)" ]; then rm "$HOME/cut"; kill -9 "$PPID"; exit 1; fi
exec '${real('mv')}' "$@"`
	});
	const reinstall = (...more: string[]): Run => install('--checkout', hub, '--content', content, ...more);
	const installed = reinstall('--auto-update');
	expect(installed.status, installed.stderr).toBe(0);
	expect(await lines('pnpm')).toEqual([`${hub} install`, `${hub} build`]);
	await rm(join(ts.home, 'pnpm'));

	const units = dirname(box.unit);
	const updater = await readFile(join(units, UPDATER), 'utf8');
	/** 타이머가 띄우는 유닛의 명령을 그 유닛의 PATH 로 부른다. 맨 앞의 콜론은 systemd 가 읽는 것이다 */
	const tick = (): Run => {
		const [command = ''] = settings(updater, 'ExecStart');
		const [, PATH = ''] = /^"PATH=(.*)"$/.exec(settings(updater, 'Environment')[0] ?? '') ?? [];
		const r = spawnSync('/bin/sh', ['-c', command.replace(/^:/, '')], { encoding: 'utf8', env: { HOME: ts.home, PATH }, timeout: 120_000 });
		return { status: r.status, stdout: r.stdout, stderr: r.stderr };
	};
	return {
		...box, hub, next: hub + '.next', previous: hub + '.previous', content, units, first, publish, head, reinstall, tick,
		/** 도는 서비스의 정의. 내려가 있으면 null 이다 */
		running: (): Promise<string | null> => readFile(join(ts.home, 'running'), 'utf8').catch(() => null)
	};
}

/** 허브의 화면이 읽는 마지막 결과. 읽는 쪽의 꼴로 푼다. 기기의 경로와 오류 원문은 남기지 않는다 */
function noted(state: string): Record<string, unknown> | null {
	const text = readFileSync(join(state, 'data/update.json'), 'utf8');
	expect(text).not.toMatch(/\/|오류|error/i);
	return readHubUpdate(JSON.parse(text));
}

/** 폴더를 바꾸고 다시 띄울 때 systemd 에 하는 일 */
const SWAPPED = [`stop ${UNIT}`, 'daemon-reload', `enable ${UNIT}`, `restart ${UNIT}`, 'daemon-reload', `enable --now ${TIMER}`];

// 시험 하나가 설치와 업데이트를 여러 번 끝까지 돌린다
describe('스스로 하는 업데이트', { timeout: 180_000 }, () => {
	it('원격이 그대로이거나 문서와 시험만 바뀌었으면 아무 말 없이 그대로 둔다', async () => {
		const { state, hub, first, publish, head, tick, lines } = await updating();
		const before = await lines('journal');
		expect(tick()).toEqual({ status: 0, stdout: '', stderr: '' });
		expect(noted(state)).toMatchObject({ result: 'current', target: first });
		expect(await readdir(dirname(hub))).toEqual(['hub']);

		await publish({ 'docs/guide.md': '', 'tests/a.test.ts': '', '.github/workflows/ci.yml': '', 'README.md': '새 문서' });
		expect(tick()).toEqual({ status: 0, stdout: '', stderr: '' });
		expect(await lines('pnpm')).toEqual([]);
		expect(await lines('journal')).toEqual(before);
		expect(await head(hub)).toBe(first);
		// 원격은 앞섰지만 올라가 있는 커밋을 적어야 화면이 도는 판과 견준다
		expect(noted(state)).toMatchObject({ result: 'current', target: first });

		await gitIn(hub)('remote', 'set-url', 'origin', join(dirname(hub), 'gone'));
		expect(tick().status).toBe(1);
		const offline = noted(state);
		expect(offline).toMatchObject({ result: 'waiting', reason: 'offline', target: null });
		// 밀리기 시작한 때는 까닭이 바뀌어도 이어 간다
		await writeFile(join(hub, 'README.md'), '고침');
		expect(tick().status).toBe(1);
		expect(noted(state)).toMatchObject({ result: 'failed', reason: 'checkout', since: offline?.since });
	});

	it('새 판이 나오면 옆 폴더에서 빌드해 따로 띄워 본 뒤 폴더를 바꾸고, 설치할 때의 설정 그대로 다시 띄운다', async () => {
		const { ts, state, hub, next, previous, first, publish, head, reinstall, tick, lines, changes, running } = await updating();
		const media = join(ts.home, 'media');
		await mkdir(media);
		const installed = reinstall('--auto-update', '--sync-remote', 'origin', '--media-store', media);
		expect(installed.status, installed.stderr).toBe(0);
		await rm(join(ts.home, 'pnpm'));
		const [before, definition] = [(await lines('journal')).length, await running()];
		expect(definition).toContain(`HUB_MEDIA_STORE=${media}`);
		const second = await publish({ 'src/a.ts': '둘째' });
		const r = tick();
		expect(r.status, r.stderr).toBe(0);
		expect(r.stdout).toContain(`새 판으로 바꿨다: ${first.slice(0, 9)} → ${second.slice(0, 9)}`);
		expect(await lines('pnpm')).toEqual([`${next} install`, `${next} build`]);
		expect((await lines('journal')).slice(before)).toEqual(SWAPPED);
		// 내용, 원격, 매체 폴더, 캐시와 데이터의 자리가 모두 같다
		expect(await running()).toBe(definition);
		expect(await head(hub)).toBe(second);
		expect(await head(previous)).toBe(first);
		expect(noted(state)).toMatchObject({ result: 'updated', target: second });
		expect(await changes()).toEqual([`serve --bg --https=18002 ${TARGET}`]);

		// 도는 허브의 포트와 내용이 아닌 자리에서 띄워 보고 끝냈다
		const [trial] = (await lines('trials')).map((line) => JSON.parse(line) as Record<string, string>);
		expect(trial).toMatchObject({ PRESENTATION_CONTENT: join(next, 'examples/content') });
		expect(trial?.PORT).not.toBe('18001');
		expect(() => process.kill(Number(trial?.pid), 0)).toThrow('ESRCH');
		expect(existsSync(trial?.HUB_DATA_DIR ?? '')).toBe(false);

		// 다음 판은 물러난 폴더를 다시 쓴다. 의존성은 이어 쓰고, 커밋에 없는 파일은 남기지 않는다
		await writeFile(join(previous, 'node_modules/kept'), '');
		await writeFile(join(previous, 'stray'), '');
		const third = await publish({ 'src/a.ts': null });
		expect(tick().status).toBe(0);
		expect(await head(hub)).toBe(third);
		expect(await head(previous)).toBe(second);
		expect((await readdir(dirname(hub))).toSorted()).toEqual(['hub', 'hub.previous']);
		expect(await readdir(join(hub, 'node_modules'))).toEqual(['kept']);
		for (const gone of ['stray', 'src']) expect(await readdir(hub)).not.toContain(gone);
		expect(await readdir(state)).not.toContain('.lock');
	});

	it.each<[string, Files, string]>([
		['빌드하지 못하면', { 'build-fails': '' }, '빌드 오류'],
		['따로 띄웠을 때 뜨지 않으면', { 'trial-fails': '' }, '뜨다가 멈췄다'],
		['따로 띄웠을 때 장면을 빌드하지 못하면', { 'decks.json': decks({ generation: null }) }, '예제의 장면을 빌드하지 못했다'],
		['그 판의 update.sh 를 읽지 못하면', { 'ops/linux/update.sh': 'if\n' }, '새 판의 update.sh 를 읽지 못한다']
	])('새 판을 %s 도는 허브를 건드리지 않고, main 이 더 나아갈 때까지 다시 해 보지 않는다', async (_when, broken, reason) => {
		const { state, hub, first, publish, head, tick, lines, running } = await updating();
		const [before, definition] = [await lines('journal'), await running()];
		const bad = await publish(broken);
		const r = tick();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(reason);
		const failed = noted(state);
		expect(failed).toMatchObject({ result: 'failed', reason: 'build', target: bad });
		const built = await lines('pnpm');
		const again = tick();
		expect(again.status).toBe(1);
		expect(again.stderr).toContain('다시 시도하지 않는다');
		expect(noted(state)).toEqual({ ...failed, checkedAt: expect.any(String) });
		// 원격에 닿지 못한 회차가 끼어도 그 커밋이 왜 안 됐는지는 바뀌지 않는다
		const origin = (await gitIn(hub)('remote', 'get-url', 'origin')).trim();
		await gitIn(hub)('remote', 'set-url', 'origin', join(dirname(hub), 'gone'));
		expect(tick().status).toBe(1);
		expect(noted(state)).toMatchObject({ result: 'waiting', reason: 'offline' });
		await gitIn(hub)('remote', 'set-url', 'origin', origin);
		// 받을 커밋을 알기 전에 멈춘 회차가 끼어도 같다
		await writeFile(join(hub, 'left-over'), '');
		expect(tick().status).toBe(1);
		expect(noted(state)).toMatchObject({ result: 'failed', reason: 'checkout', target: null });
		await rm(join(hub, 'left-over'));
		expect(tick().status).toBe(1);
		expect(noted(state)).toEqual({ ...failed, checkedAt: expect.any(String) });
		expect(await lines('pnpm')).toEqual(built);
		expect(await lines('journal')).toEqual(before);
		expect(await running()).toBe(definition);
		expect(await head(hub)).toBe(first);

		const fixed = await publish(undo(broken));
		expect(tick().status).toBe(0);
		expect(await head(hub)).toBe(fixed);
	});

	it('의존성을 내려받지 못한 것은 새 판의 잘못이 아니므로 몇 번이든 다음 회차에 다시 해 본다', async () => {
		const { ts, state, hub, publish, head, tick } = await updating();
		const second = await publish({ 'src/a.ts': '' });
		await writeFile(join(ts.home, 'offline'), '');
		for (let i = 0; i < 4; i++) expect(tick()).toMatchObject({ status: 1, stderr: expect.stringContaining('다음 회차에 다시 한다. 의존성을 설치하지 못했다') });
		expect(noted(state)).toMatchObject({ result: 'waiting', reason: 'packages', target: second });
		await rm(join(ts.home, 'offline'));
		expect(tick().status).toBe(0);
		expect(await head(hub)).toBe(second);
	});

	it.each(['disk-full', 'port-taken'])('빌드해 띄워 보다가 기기의 사정(%s)으로 멈춘 것은 새 판의 잘못으로 적지 않는다', async (trouble) => {
		const { ts, hub, publish, head, tick } = await updating();
		const second = await publish({ 'src/a.ts': '' });
		await writeFile(join(ts.home, trouble), '');
		expect(tick()).toMatchObject({ status: 1, stderr: expect.stringContaining('다음 회차에 다시 해 본다') });
		await rm(join(ts.home, trouble));
		expect(tick().status).toBe(0);
		expect(await head(hub)).toBe(second);
	});

	it.each([
		['강제로 끝나', 'during-build', (state: string) => `kill -9 "$(readlink "${state}/.lock")"`],
		['디스크가 모자라', 'disk-full', () => ''],
		['잠금 파일이 맞지 않아', 'lockfile', () => '']
	])('빌드가 %s 세 번 끝내지 못하면 main 이 더 나아갈 때까지 다시 빌드하지 않는다', async (_why, file, script) => {
		const { ts, state, hub, first, publish, head, tick, lines } = await updating();
		await publish({ 'src/a.ts': '' });
		await writeFile(join(ts.home, file), script(state));
		const before = await lines('journal');
		for (let i = 0; i < 3; i++) expect(tick().status).not.toBe(0);
		const built = await lines('pnpm');
		expect(built).toHaveLength(file === 'disk-full' ? 6 : 3);
		for (let i = 0; i < 2; i++) expect(tick().status).toBe(1);
		expect(tick().stderr).toContain('다시 시도하지 않는다');
		expect(await lines('pnpm')).toEqual(built);
		expect(await lines('journal')).toEqual(before);

		await rm(join(ts.home, file));
		const fixed = await publish({ 'src/a.ts': '고침' });
		expect(await head(hub)).toBe(first);
		expect(tick().status).toBe(0);
		expect(await head(hub)).toBe(fixed);
	});

	it.each<[string, Files, string]>([
		['답하지 않으면', { 'no-answer': '' }, '답하지 않는다'],
		['장면을 빌드하지 못해 덱을 읽지 못하면', { 'decks.json': decks({ decks: [], unreadable: [{ id: 'demo' }] }) }, '열리지 않는 덱이 있다: demo'],
		['덱이 쓰던 장면을 찾지 못하면', { 'decks.json': decks({ decks: [{ id: 'demo', warnings: [{ rule: 'unknown-scene' }] }] }) }, '열리지 않는 덱이 있다: demo'],
		['덱이 쓰던 장면의 판이 구간보다 낮으면', { 'decks.json': decks({ decks: [{ id: 'demo', warnings: [{ rule: 'scene-version-newer' }] }] }) }, '열리지 않는 덱이 있다: demo']
	])('바꾼 새 판이 %s 앞 판으로 되돌리고, 같은 커밋을 다시 해 보지 않는다', async (_when, broken, reason) => {
		const { hub, next, first, publish, head, tick, lines, running, units } = await updating();
		const definition = await running();
		const second = await publish(broken);
		const r = tick();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(reason);
		expect(r.stderr).toContain(`앞 판 ${first.slice(0, 9)} 으로 되돌렸다`);
		expect(await head(hub)).toBe(first);
		expect(await head(next)).toBe(second);
		expect(await running()).toBe(definition);
		expect(await readdir(units)).toContain(TIMER);

		const before = await lines('journal');
		const again = tick();
		expect(again.status).toBe(1);
		expect(again.stderr).toContain('다시 시도하지 않는다');
		expect(await lines('journal')).toEqual(before);

		const fixed = await publish(undo(broken));
		expect(tick().status).toBe(0);
		expect(await head(hub)).toBe(fixed);
	});

	it.each([
		['허브를 내린 사이에 기기의 사정이 달라져', 'stop', 'echo no > "$HOME/linger"', 'enable-linger'],
		['새 판을 띄운 사이에 기기의 사정이 달라져', 'start', 'echo no > "$HOME/linger"; echo false > "$HOME/https"', 'enable-linger'],
		['새 판을 띄운 사이에 HTTPS 주소가 끊겨', 'start', 'echo false > "$HOME/https"', 'curl 종료 코드 35']
	] as const)('%s 두 판의 설치가 모두 멈춰도 앞 판의 서비스는 돌게 하고, 그 뒤로는 건드리지 않는다', async (_when, moment, change, reason) => {
		const { ts, hub, first, publish, head, tick, lines, running, during } = await updating();
		const definition = await running();
		const template = 'ops/linux/presentation-hub.service.template';
		const second = await publish({ [template]: (await readFile(join(HUB, template), 'utf8')).replace('RestartSec=2', 'RestartSec=9') });
		await during(moment, change);
		const r = tick();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(reason);
		expect(r.stderr).toContain('서비스만 띄웠다');
		expect(await running()).toBe(definition);
		expect(await head(hub)).toBe(first);

		// 사정이 그대로인 동안에는 도는 허브를 내리지도 다시 띄우지도 않는다
		const before = await lines('journal');
		expect(tick()).toMatchObject({ status: 1, stderr: expect.stringContaining(reason) });
		expect(await lines('journal')).toEqual(before);

		// 커밋의 잘못이 아니었으므로 사정이 풀리면 같은 커밋으로 바꾼다
		for (const file of ['during-' + moment, 'linger', 'https']) await rm(join(ts.home, file), { force: true });
		expect(tick().status).toBe(0);
		expect(await head(hub)).toBe(second);
		expect(await running()).toContain('RestartSec=9');
	});

	it('앞 판도 답하지 않으면 systemd 에 맡기고 손으로 할 명령을 내며, 그 뒤 사람이 내린 허브를 띄우지 않는다', async () => {
		const { ts, hub, first, publish, head, tick, running } = await updating();
		await publish({ 'src/a.ts': '' });
		await writeFile(join(ts.home, 'no-answer'), '');
		const r = tick();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(join(hub, 'ops/linux/install.sh') + ' --name probe --port 18001');
		expect(r.stderr).toContain(`앞 판이 ${TARGET} 에서 답하지 않는다`);
		expect(await running()).not.toBeNull();
		expect(await head(hub)).toBe(first);

		await rm(join(ts.home, 'running'));
		expect(tick()).toMatchObject({ status: 0, stdout: expect.stringContaining('서비스가 내려가 있어') });
		expect(await running()).toBeNull();
	});

	it('허브를 내린 사이에 그 포트가 인터넷에 열리면 어느 판도 띄우지 않고, 닫힌 뒤의 회차가 앞 판을 띄운다', async () => {
		const { hub, first, publish, head, tick, running, during, reservation } = await updating();
		await publish({ 'src/a.ts': '' });
		const served = serving(18002, TARGET) as object;
		await during('stop', await reservation({ ...served, AllowFunnel: { 'hub.example.test:18002': true } }));
		for (let i = 0; i < 2; i++) {
			const r = tick();
			expect(r.status).toBe(1);
			expect(r.stderr).toContain('인터넷에 열려 있다');
			expect(r.stderr).toContain('앞 판을 띄우지 못했다');
			expect(await running()).toBeNull();
		}
		spawnSync('sh', ['-c', await reservation(served)]);
		expect(tick()).toMatchObject({ status: 0, stdout: expect.stringContaining('되돌리고 앞 판을 띄운다') });
		expect(await running()).not.toBeNull();
		expect(await head(hub)).toBe(first);
	});

	it('새 판을 띄운 직후에 HTTPS 주소가 한 번 답하지 않은 것으로 되돌리지 않는다', async () => {
		const { hub, publish, head, tick, during } = await updating();
		const second = await publish({ 'src/a.ts': '' });
		await during('start', 'echo \'rm "$HOME/https"; false\' > "$HOME/https"');
		const r = tick();
		expect(r.status, r.stderr).toBe(0);
		expect(await head(hub)).toBe(second);
	});

	it.each([
		['허브를 내린 뒤', 'hub hub.previous', 'first'],
		['체크아웃이 물러나고 새 판이 들어오기 전에', 'hub.next hub', 'first'],
		['새 판을 띄우다가', 'start', 'second']
	] as const)('%s 강제로 끝나도 다음 회차가 알아보고 허브를 띄운다', async (_when, moment, expected) => {
		const { ts, state, hub, first, publish, head, tick, lines, running, during } = await updating();
		const second = await publish({ 'src/a.ts': '' });
		if (moment === 'start') {
			// update.sh 와, 그것이 부른 install.sh 를 함께 끝낸다. 서비스는 뜨기 전이다
			await during('start', `rm "$HOME/during-start" "$HOME/running"
kill -9 "$(readlink "${state}/.lock")" "$(ps -o ppid= -p "$PPID" | tr -d ' ')"`);
		} else {
			await writeFile(join(ts.home, 'cut'), moment.split(' ').map((name) => join(dirname(hub), name)).join(' '));
		}
		expect(tick().status).not.toBe(0);
		expect(await running()).toBeNull();

		const r = tick();
		expect(r.status, r.stderr).toBe(0);
		expect(await running()).not.toBeNull();
		expect(await head(hub)).toBe(expected === 'first' ? first : second);
		// 이미 빌드한 새 판은 다시 빌드하지 않고 쓴다
		expect(tick().status).toBe(0);
		expect(await head(hub)).toBe(second);
		expect(await lines('pnpm')).toHaveLength(2);
	});

	it('허브를 내리기 전에 끊겼으면 도는 허브를 다시 띄우지 않는다', async () => {
		const { state, hub, first, publish, head, tick, lines } = await updating();
		const second = await publish({ 'src/a.ts': '' });
		await mkdir(join(state, 'update'));
		await writeFile(join(state, 'update/pending'), `${first} ${second}\n`);
		const before = await lines('journal');
		expect(tick().status).toBe(0);
		expect(await lines('journal')).toEqual(before);
		expect(tick().status).toBe(0);
		expect(await head(hub)).toBe(second);
	});

	it('되돌리다가 강제로 끝나도 다음 회차가 앞 판을 띄운다', async () => {
		const { ts, hub, next, first, publish, head, tick, running } = await updating();
		await publish({ 'no-answer': '' });
		await writeFile(join(ts.home, 'cut'), `${hub} ${next}`);
		expect(tick().status).not.toBe(0);
		expect(await running()).toBeNull();
		expect(tick().status).toBe(0);
		expect(await head(hub)).toBe(first);
		expect(await running()).not.toBeNull();
	});

	type Hub = Awaited<ReturnType<typeof updating>>;
	it.each<[string, (hub: Hub) => Promise<unknown>, string]>([
		['고친 파일이 있으면', ({ hub }) => writeFile(join(hub, 'README.md'), '고침'), '커밋하지 않은 파일이 있다( M README.md)'],
		['main 이 아닌 브랜치이면', ({ hub }) => gitIn(hub)('switch', '--quiet', '-c', 'other'), '체크아웃이 main 이 아니다(other)'],
		['원격에 없는 커밋이 있으면', ({ hub }) => gitIn(hub)('commit', '--quiet', '--allow-empty', '-m', '여기만'), '원격 main 의 이력에 없다'],
		['다른 브랜치에 원격에 없는 커밋이 있으면', async ({ hub }) => {
			await gitIn(hub)('switch', '--quiet', '-c', 'work');
			await gitIn(hub)('commit', '--quiet', '--allow-empty', '-m', '여기만');
			await gitIn(hub)('switch', '--quiet', 'main');
		}, '원격에 없는 커밋이 든 브랜치가 있다(work)'],
		['stash 가 남아 있으면', async ({ hub }) => {
			await writeFile(join(hub, 'README.md'), '고침');
			await gitIn(hub)('stash', '--quiet');
		}, 'stash 가 남아 있다'],
		['딸린 워크트리가 있으면', ({ hub, ts }) => gitIn(hub)('worktree', 'add', '--quiet', '--detach', join(ts.home, 'tree')), '딸린 워크트리가 있다'],
		['다른 서비스도 같은 체크아웃으로 돌면', ({ units, unit }) => cp(unit, join(units, 'dev.presentation-hub.other.service')), '다른 서비스(dev.presentation-hub.other.service)'],
		['다른 서비스가 옆 폴더로 돌면', async ({ hub, units, unit }) => {
			const definition = (await readFile(unit, 'utf8')).replace(`WorkingDirectory=${hub}`, `WorkingDirectory=${hub}.previous`);
			await writeFile(join(units, 'dev.presentation-hub.other.service'), definition);
		}, '다른 서비스(dev.presentation-hub.other.service)'],
		['새 판이 다른 Node 로 돌면', ({ publish }) => publish({ '.node-version': '99.0.0\n' }), '새 판은 Node v99.0.0 로 돈다'],
		['Serve 항목이 사라졌으면', ({ ts }) => writeFile(join(dirname(ts.bin), 'status.json'), '{}'), '업데이트는 항목을 더하지 않는다'],
		['HTTPS 주소만 답하지 않으면', ({ ts }) => writeFile(join(ts.home, 'https'), 'false'), 'curl 종료 코드 35'],
		['로그아웃하면 꺼지는 계정이 됐으면', ({ ts }) => writeFile(join(ts.home, 'linger'), 'no'), 'enable-linger'],
		['정의를 쓸 디스크가 없으면', ({ ts }) => fakeCommands(dirname(ts.bin), { mktemp: 'echo "No space left on device" >&2; exit 1' }), 'No space left on device']
	])('%s 바꾸지 않고 까닭을 낸다', async (_when, change, message) => {
		const box = await updating();
		const { hub, publish, head, tick, lines, running } = box;
		await publish({ 'src/a.ts': '' });
		await change(box);
		const [before, definition, commit] = [await lines('journal'), await running(), await head(hub)];
		const r = tick();
		expect(r.status).toBe(1);
		expect(r.stderr).toContain(message);
		expect(await lines('journal')).toEqual(before);
		expect(await running()).toBe(definition);
		expect(await head(hub)).toBe(commit);
	});

	it('사람이 내려 둔 허브는 띄우지 않는다', async () => {
		const { ts, state, hub, first, publish, head, tick, running } = await updating();
		await publish({ 'src/a.ts': '' });
		await rm(join(ts.home, 'running'));
		expect(tick()).toMatchObject({ status: 0, stdout: expect.stringContaining('서비스가 내려가 있어') });
		expect(noted(state)).toMatchObject({ result: 'waiting', reason: 'stopped' });
		expect(await running()).toBeNull();
		expect(await head(hub)).toBe(first);
	});

	it('빌드하는 사이에 사람이 허브를 내리거나 체크아웃을 고쳤으면 바꾸지 않는다', async () => {
		const { hub, first, publish, head, tick, during, lines, running } = await updating();
		await publish({ 'src/a.ts': '' });
		const before = await lines('journal');
		await during('build', `echo 고침 > '${hub}/README.md'`);
		expect(tick()).toMatchObject({ status: 1, stderr: expect.stringContaining('커밋하지 않은 파일이 있다( M README.md)') });
		expect(await readFile(join(hub, 'README.md'), 'utf8')).toBe('고침\n');

		await gitIn(hub)('checkout', '--quiet', 'README.md');
		await publish({ 'src/a.ts': '고침' });
		await during('build', 'rm -f "$HOME/running"');
		expect(tick()).toMatchObject({ status: 0, stdout: expect.stringContaining('서비스가 내려가 있어') });
		expect(await running()).toBeNull();
		expect(await head(hub)).toBe(first);
		expect(await lines('journal')).toEqual(before);
	});

	it('내용이 방금 바뀌었으면 여섯 번까지 미룬 뒤 바꾸고, 그 판이 되돌려져도 다음 판은 처음부터 미룬다', async () => {
		const { state, hub, content, first, publish, head, tick } = await updating();
		const broken = { 'no-answer': '' };
		const second = await publish(broken);
		// 느린 기기에서 일곱 회차를 도는 사이에 2분이 지나도 방금 고친 것으로 보이게 한 시간 뒤의 때를 적는다
		const soon = new Date(Date.now() + 3_600_000).toISOString();
		const save = (): Promise<string> => gitIn(content, { GIT_COMMITTER_DATE: soon })('commit', '--quiet', '--allow-empty', '-m', '고치는 중');
		await save();
		const deferred = { status: 0, stdout: expect.stringContaining('다음 회차로 미룬다') };
		for (let i = 0; i < 6; i++) expect(tick()).toMatchObject(deferred);
		expect(noted(state)).toMatchObject({ result: 'waiting', reason: 'editing', target: second });
		expect(tick()).toMatchObject({ status: 1, stderr: expect.stringContaining(`새 판 ${second.slice(0, 9)} 이 제대로 뜨지 않아`) });
		expect(noted(state)).toMatchObject({ result: 'failed', reason: 'rolled-back', target: second });

		await publish(undo(broken));
		await save();
		expect(tick()).toMatchObject(deferred);
		expect(await head(hub)).toBe(first);
	});

	it('도는 허브가 답하는데 덱 목록을 받지 못하면 견줄 것 없이 바꾸지 않고 미룬다', async () => {
		const { ts, hub, first, publish, head, tick, lines } = await updating();
		const second = await publish({ 'src/a.ts': '' });
		await writeFile(join(ts.home, 'no-decks'), '');
		const before = await lines('journal');
		expect(tick()).toMatchObject({ status: 0, stdout: expect.stringContaining('덱 목록을 받지 못해') });
		expect(await lines('journal')).toEqual(before);
		expect(await head(hub)).toBe(first);
		await rm(join(ts.home, 'no-decks'));
		expect(tick().status).toBe(0);
		expect(await head(hub)).toBe(second);
	});

	it('서비스가 도는지 읽지 못하면 띄운 것으로 치지 않고, 읽히는 회차가 허브를 띄운다', async () => {
		const { ts, state, first, publish, tick, running } = await updating();
		const second = await publish({ 'src/a.ts': '' });
		// 허브를 내린 뒤 끊겼고, 앞 판의 설치는 linger 에서 멈추고, systemd 는 상태를 답하지 않는다
		await mkdir(join(state, 'update'));
		await writeFile(join(state, 'update/pending'), `${first} ${second}\n`);
		await rm(join(ts.home, 'running'));
		await writeFile(join(ts.home, 'linger'), 'no');
		await writeFile(join(ts.home, 'state-unread'), '');
		expect(tick()).toMatchObject({ status: 1, stderr: expect.stringContaining('앞 판을 띄우지 못했다') });
		expect(await running()).toBeNull();
		await rm(join(ts.home, 'state-unread'));
		expect(tick()).toMatchObject({ status: 1, stderr: expect.stringContaining('서비스만 띄웠다') });
		expect(await running()).not.toBeNull();
	});

	it('되돌릴 때 디스크가 차서 서비스 정의를 베끼지 못하고 앞 판의 설치도 멈추면, 적어 둔 정의를 옮겨 서비스를 띄운다', async () => {
		const { ts, first, hub, publish, head, tick, running, during } = await updating();
		const definition = await running();
		const template = 'ops/linux/presentation-hub.service.template';
		await publish({ 'no-answer': '', [template]: (await readFile(join(HUB, template), 'utf8')).replace('RestartSec=2', 'RestartSec=9') });
		const cp = spawnSync('sh', ['-c', 'command -v cp'], { encoding: 'utf8' }).stdout.trim();
		await fakeCommands(dirname(ts.bin), { cp: `case "$HOME/full $*" in *"/update/unit "*) if [ -f "$HOME/full" ]; then exit 1; fi ;; esac\nexec '${cp}' "$@"` });
		await during('start', 'touch "$HOME/full"; echo no > "$HOME/linger"');
		expect(tick()).toMatchObject({ status: 1, stderr: expect.stringContaining('서비스만 띄웠다') });
		expect(await running()).toBe(definition);
		expect(await head(hub)).toBe(first);
	});

	it('새 판의 폴더가 만들다 만 것이면 지우고 새로 만들며, 위쪽 폴더의 저장소에 쓰지 않는다', async () => {
		const { hub, next, publish, head, tick } = await updating();
		const second = await publish({ 'src/a.ts': '' });
		const above = dirname(hub);
		await gitIn(above)('init', '--quiet', '-b', 'main');
		const config = await readFile(join(above, '.git/config'), 'utf8');
		await mkdir(join(next, '.git'), { recursive: true });
		await writeFile(join(next, '.git/presentation-hub-update'), '');
		const r = tick();
		expect(r.status, r.stderr).toBe(0);
		expect(await head(hub)).toBe(second);
		expect(await readFile(join(above, '.git/config'), 'utf8')).toBe(config);
		expect(await gitIn(above)('for-each-ref')).toBe('');
	});

	it('업데이트가 쓸 자리가 다른 폴더로 가는 링크면 그 폴더를 건드리지 않는다', async () => {
		const { ts, hub, next, first, publish, head, tick } = await updating();
		await publish({ 'src/a.ts': '' });
		const other = join(ts.home, 'other.next');
		await mkdir(join(other, '.git'), { recursive: true });
		await writeFile(join(other, '.git/presentation-hub-update'), '');
		await symlink(other, next);
		expect(tick()).toMatchObject({ status: 1, stderr: expect.stringContaining('다른 폴더가 있다') });
		expect(await readdir(other)).toEqual(['.git']);
		expect(await readdir(join(other, '.git'))).toEqual(['presentation-hub-update']);
		expect(await head(hub)).toBe(first);
	});

	it('업데이트하는 사이에는 같은 이름을 걷거나 설치하지 못한다', async () => {
		const { hub, publish, head, tick, during, lines } = await updating();
		const second = await publish({ 'src/a.ts': '' });
		await during('build', `bash '${join(HUB, 'ops/linux/uninstall.sh')}' --name probe >> "$HOME/refused" 2>&1`);
		expect(tick().status).toBe(0);
		expect((await lines('refused'))[0]).toContain('같은 이름의 설치나 걷기, 업데이트가 돌고 있다');
		expect(await head(hub)).toBe(second);
	});

	it('--auto-update 로 설치하면 타이머를 켜고, 빼고 다시 설치하거나 걷으면 타이머와 두 유닛을 없앤다', async () => {
		const { ts, hub, next, state, units, publish, tick, reinstall, uninstall, lines } = await updating();
		const timerOn = (): boolean => existsSync(join(ts.home, 'timer'));
		expect((await readdir(units)).toSorted()).toEqual([UNIT, TIMER, UPDATER].toSorted());
		expect(timerOn()).toBe(true);
		const timer = await readFile(join(units, TIMER), 'utf8');
		expect(settings(timer, 'OnActiveSec')).toEqual(['3min']);
		expect(settings(timer, 'OnUnitInactiveSec')).toEqual(['10min']);
		expect(settings(timer, 'WantedBy')).toEqual(['timers.target']);
		await publish({ 'build-fails': '' });
		expect(tick().status).toBe(1);

		// 바꿀 일만 낸다
		const off = [`would: systemctl --user disable --now ${TIMER}`, `would: rm ${join(units, UPDATER)}`, `would: rm ${join(units, TIMER)}`];
		const on = [`would: write ${join(units, UPDATER)}`, `would: write ${join(units, TIMER)}`, `would: systemctl --user enable --now ${TIMER}`];
		const planned = (r: Run): string[] => r.stdout.split('\n').filter((line) => line.startsWith('would:') && line.includes('.update.'));
		const before = await lines('journal');
		expect(planned(reinstall('--dry-run', '--auto-update'))).toEqual(on);
		expect(planned(reinstall('--dry-run'))).toEqual(off);
		expect(planned(uninstall('--dry-run'))).toEqual(off);
		expect(await lines('journal')).toEqual(before);

		const removed = [`disable --now ${TIMER}`, 'daemon-reload', `reset-failed ${TIMER} ${UPDATER}`];
		const plain = reinstall();
		expect(plain.status, plain.stderr).toBe(0);
		expect(plain.stdout).toContain(`업데이트가 쓰던 폴더가 남아 있다. 더 쓰지 않으면 지운다: ${next}`);
		expect((await lines('journal')).slice(before.length)).toEqual(['daemon-reload', `enable ${UNIT}`, `restart ${UNIT}`, ...removed]);
		expect(await readdir(units)).toEqual([UNIT]);
		expect(timerOn()).toBe(false);
		const result = join(state, 'data/update.json');
		expect(existsSync(result)).toBe(false);

		expect(reinstall('--auto-update').status).toBe(0);
		expect(tick().status).toBe(1);
		expect(noted(state)).toMatchObject({ result: 'failed' });
		const started = (await lines('journal')).length;
		const gone = uninstall();
		expect(gone.status, gone.stderr).toBe(0);
		// 서비스를 내리기 전에 타이머부터 끈다
		expect((await lines('journal')).slice(started, started + 4)).toEqual([...removed, `disable --now ${UNIT}`]);
		expect(await readdir(units)).toEqual([]);
		expect(timerOn()).toBe(false);
		expect(await readdir(state)).not.toContain('update');
		expect(existsSync(hub)).toBe(true);
		// 걷으면 타이머의 흔적도 없다. 그 뒤에 손으로 설치한 허브에 앞 결과가 남지 않는다
		expect(existsSync(result)).toBe(true);
		expect(reinstall().status).toBe(0);
		expect(existsSync(result)).toBe(false);
	});

	it('훅 진단값을 받는 서비스에는 --auto-update 를 받지 않고, 손으로 부른 업데이트도 바꾸지 않는다', async () => {
		const { env, units, publish, reinstall, tick, lines } = await updating();
		env.HUB_WRITER_HOOK_PROOF = 'opaque-sample';
		const refused = reinstall('--auto-update');
		expect(refused.status).toBe(1);
		expect(refused.stderr).toContain('--auto-update 를 빼고 설치한다');
		expect(reinstall().status).toBe(0);
		expect(await readdir(units)).toEqual([UNIT]);

		await publish({ 'src/a.ts': '' });
		const before = await lines('journal');
		expect(tick()).toMatchObject({ status: 1, stderr: expect.stringContaining('훅 진단값을 받아 설치한 서비스다') });
		expect(await lines('journal')).toEqual(before);
	});

	it('바꿀 수 없는 체크아웃이면 빌드하기 전에 멈추고, 이전 판의 설치 기록이면 다시 설치하라고 한다', async () => {
		const { ts, hub, reinstall, tick, lines } = await updating();
		await rename(join(hub, '.git'), join(ts.home, 'history'));
		const before = await lines('journal');
		const r = reinstall('--auto-update');
		expect(r.status).toBe(1);
		expect(r.stderr).toContain('따로 받은 체크아웃(git clone)에서만 한다');
		expect(await lines('pnpm')).toEqual([]);

		await writeRecord('linux', ts.home, { port: 18001, httpsPort: 18002, serveOwned: true });
		expect(tick()).toMatchObject({ status: 1, stderr: expect.stringContaining('이전 판의 기록') });
		expect(await lines('journal')).toEqual(before);
	});

	// 사용자 systemd 없이도 도는 문법 검사다. 실제 systemd 가 있는 CI 의 Linux 러너에서 돈다
	it.skipIf(process.platform !== 'linux' || spawnSync('systemd-analyze', ['--version']).status !== 0)(
		'실제 systemd 가 업데이트의 두 유닛을 받고 모르는 설정이 없다고 본다', async () => {
			const { ts, units } = await updating();
			const verified = spawnSync('systemd-analyze', ['--user', '--man=no', 'verify', join(units, UPDATER), join(units, TIMER)], {
				encoding: 'utf8', env: { ...process.env, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? ts.home }
			});
			expect(verified.status, verified.stderr).toBe(0);
			expect(verified.stderr).not.toContain('presentation-hub');
		}
	);
});
