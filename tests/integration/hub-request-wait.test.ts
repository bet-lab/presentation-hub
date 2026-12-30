/** 빌드한 hub request wait가 작업 파일의 요청을 지켜보고, 받은 요청을 진행 중으로 바꾼다. 상태를 저장하는 허브의 답만 시험이 정한다. */
import { createHash } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, it, onTestFinished } from 'vitest';
import { HUB_COMMAND_VERSION } from '../../src/slices/content-landing/index.server.ts';
import { deckCommands, put, runHub } from '../helpers/deck-commands.ts';

const [first, second, third] = [1, 2, 3].map((n) => `0000000${n}-10d1-45a3-9dfd-1fb2a3827302`);
const segment = (id: string) => ({ id, scene: 'map', sceneVersion: 1, seed: 1, props: { title: id }, beats: [] });
const deck = (id: string) => JSON.stringify({ v: 1, id, title: id, canvas: { w: 1280, h: 720 }, theme: 'default', segments: [segment('a')] });
type RequestFile = { id: string; at: string; target: object; text: string; status: string; reply?: string };
const made = (id: string, day: number, text: string, more: Partial<RequestFile> = {}): RequestFile =>
	({ id, at: `2026-12-0${day}T03:04:05.000Z`, target: { segment: 'a' }, text, status: 'open', ...more });
const file = (id: string, of = 'talk') => `decks/${of}/requests/${id}.json`;
const files = (...rows: RequestFile[]) => Object.fromEntries(rows.map((row) => [file(row.id), JSON.stringify(row)]));
const base = {
	'scenes/map/scene.ts': 'export {};', 'scenes/map/Scene.svelte': '<p></p>', 'decks/talk/deck.json': deck('talk'), 'decks/other/deck.json': deck('other')
};

/** 서버처럼 파일의 내용에서 만든 태그 */
const tagOf = (row: RequestFile) => `"${createHash('sha256').update(JSON.stringify(row)).digest('hex')}"`;

/** 요청 파일의 상태만 바꾸는 허브. before 는 요청을 읽고 답하기 바로 앞이다. 읽은 뒤에 달라진 요청의 답은 받지 않는다. drops 면 저장하고도 답을 보내지 않는다 */
async function statusHub(rows: RequestFile[], before: (id: string) => unknown = () => {}, drops = false) {
	const stored = new Map(rows.map((row) => [row.id, row]));
	const calls: string[] = [];
	const missingCommit = new Set<string>();
	const server = createServer(async (request, response) => {
		const chunks: Buffer[] = [];
		for await (const chunk of request) chunks.push(Buffer.from(chunk));
		const send = (status: number, body: object, tag = '') => {
			response.writeHead(status, { 'content-type': 'application/json', etag: tag });
			response.end(JSON.stringify(body));
		};
		if (request.url === '/api/hub/command-version') return send(200, { version: HUB_COMMAND_VERSION });
		const { action, id, status } = JSON.parse(Buffer.concat(chunks).toString());
		calls.push(`${action} ${id}`);
		before(id);
		const row = stored.get(id);
		if (!row) return send(404, { state: 'rejected', code: 'request', message: '요청을 찾지 못했습니다.' });
		if (action === 'read' && missingCommit.has(id)) return send(200, { state: 'read', head: 'a'.repeat(40), source: 'commit' }, tagOf(row));
		if (action === 'read') return send(200, { state: 'read', head: 'a'.repeat(40), request: row }, tagOf(row));
		if (request.headers['if-match'] !== tagOf(row)) return send(412, { state: 'rejected', code: 'request', message: '요청 파일이 달라졌습니다.' });
		const next = { ...row, status };
		stored.set(id, next);
		if (drops) return void response.destroy();
		send(200, { state: 'saved', head: 'b'.repeat(40), request: next }, tagOf(next));
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	onTestFinished(() => new Promise<void>((resolve) => server.close(() => resolve())));
	const address = server.address();
	if (!address || typeof address === 'string') throw new Error('포트를 확인할 수 없습니다.');
	return { url: 'http://127.0.0.1:' + address.port, calls, stored, missingCommit };
}

it('열린 요청이 있으면 먼저 남긴 것부터 보이고, 없으면 새로 올 때까지 기다린다. 서버는 부르지 않는다', async () => {
	const { root } = await deckCommands({ ...base, ...files(made(first, 2, '나중 글'), made(second, 1, '먼저 글'), made(third, 3, '하는 중', { status: 'doing' })) });
	const wait = (...args: string[]) => runHub(['request', 'wait', '--timeout', '1', '--deck', 'talk', ...args], root, 'http://127.0.0.1:9');
	const now = await wait();
	expect(now).toMatchObject({ code: 0, stderr: '' });
	expect(now.stdout).toMatch(new RegExp(`^${second} · 열림 · talk · [^]*\n글 · 먼저 글\n남은 요청 · 1개\n$`));

	await Promise.all([first, second].map((id) => rm(join(root, file(id)))));
	const waiting = wait('--json');
	let done = false;
	void waiting.then(() => { done = true; });
	// 다른 덱의 요청과 깨진 파일에는 끝나지 않는다
	await put(root, { [file(first, 'other')]: JSON.stringify(made(first, 1, '다른 덱')), [file('bad')]: '{' });
	await sleep(1500);
	expect(done).toBe(false);
	await put(root, files(made(second, 2, '새 글')));
	const came = await waiting;
	expect(came).toMatchObject({ code: 0, stderr: '' });
	expect(JSON.parse(came.stdout)).toMatchObject({ request: { id: second, text: '새 글', segment: { number: 1 } }, rest: 0, taken: false });
}, 60_000);

it('다른 에이전트가 받아 간 요청이 다시 열리면 이어서 기다리던 쪽이 받는다', async () => {
	const row = made(first, 1, '글');
	const { root } = await deckCommands({ ...base, ...files(row) });
	const hub = await statusHub([{ ...row, status: 'doing' }]);
	const waiting = runHub(['request', 'wait', '--timeout', '1', '--take', '--server', hub.url], root);
	await expect.poll(() => hub.calls, { timeout: 20_000 }).toEqual([`read ${first}`]);
	const again = made(first, 1, '다시 연 글');
	hub.stored.set(first, again);
	await put(root, files(again));
	const { code, stdout } = await waiting;
	expect(code).toBe(0);
	expect(stdout).toContain('\n글 · 다시 연 글\n');
}, 60_000);

it('--take는 보이기 전에 진행 중으로 바꾼다. 다른 에이전트가 먼저 받았거나 거둔 요청은 건너뛴다', async () => {
	const rows = [made(first, 1, '남이 받은 글'), made(second, 2, '거둔 글'), made(third, 3, '받을 글')];
	const { root } = await deckCommands({ ...base, ...files(...rows) });
	const hub = await statusHub(rows, () => {
		hub.stored.set(first, { ...rows[0], status: 'doing' });
		hub.stored.delete(second);
	});
	const { code, stdout, stderr } = await runHub(['request', 'wait', '--take', '--deck', 'talk', '--server', hub.url], root);
	expect(code).toBe(0);
	expect(stderr).toContain(`hub request show ${third} --deck talk`);
	expect(stdout).toContain(`${third} · `);
	expect(stdout).toMatch(/\n글 · 받을 글\n$/);
	expect(hub.calls).toEqual([`read ${first}`, `read ${second}`, `read ${third}`, `reply ${third}`]);
	expect(hub.stored.get(third)?.status).toBe('doing');
}, 60_000);

it('긴 요청의 원문을 확인할 수 없으면 이유와 번호를 알리고 다음 요청을 받는다', async () => {
	const rows = [made(first, 1, '확인할 수 없는 글'), made(second, 2, '다음 글')];
	const { root } = await deckCommands({ ...base, ...files(...rows) });
	const hub = await statusHub(rows);
	hub.missingCommit.add(first);
	const { code, stdout, stderr } = await runHub(['request', 'wait', '--take', '--json'], root, hub.url);
	expect(code).toBe(0);
	expect(stderr).toContain(first);
	expect(stderr).toContain('긴 요청의 원문을 확인하지 못했습니다.');
	expect(JSON.parse(stdout).request.id).toBe(second);
	expect(hub.calls).toEqual([`read ${first}`, `read ${second}`, `reply ${second}`]);
}, 60_000);

it('--take를 함께 부른 두 에이전트는 서로 다른 요청을 하나씩 받는다', async () => {
	const rows = [made(first, 1, '먼저 글'), made(second, 2, '나중 글')];
	const { root } = await deckCommands({ ...base, ...files(...rows) });
	const hub = await statusHub(rows);
	const both = await Promise.all([1, 2].map(() => runHub(['request', 'wait', '--take', '--json', '--server', hub.url], root)));
	for (const { code, stdout, stderr } of both) {
		expect(code).toBe(0);
		expect(stderr).toContain('hub request show ' + JSON.parse(stdout).request.id);
	}
	expect(both.map(({ stdout }) => JSON.parse(stdout).request.id).toSorted()).toEqual([first, second]);
}, 60_000);

it('--take는 읽은 뒤에 글이 달라졌으면 받을 때 저장된 글을 보인다', async () => {
	const { root } = await deckCommands({ ...base, ...files(made(first, 1, '처음 글')) });
	const hub = await statusHub([made(first, 1, '처음 글\n\n[더 필요한 점]\n더 크게')]);
	const { code, stdout } = await runHub(['request', 'wait', '--take', '--json', '--server', hub.url], root);
	expect(code).toBe(0);
	expect(JSON.parse(stdout)).toMatchObject({ request: {
		text: expect.stringContaining('더 크게'), status: 'doing', revision: tagOf(hub.stored.get(first)!).slice(1, -1)
	}, taken: true });
}, 60_000);

it('--take가 허브에 닿지 못하면 요청을 넘기지 않고, 바꾼 것이 없으니 다시 실행하라고 알린다', async () => {
	const { root } = await deckCommands({ ...base, ...files(made(first, 1, '글')) });
	const { code, stdout, stderr } = await runHub(['request', 'wait', '--take'], root, 'http://127.0.0.1:9');
	expect({ code, stdout }).toEqual({ code: 1, stdout: '' });
	expect(stderr).toContain(`요청을 받지 못했습니다 (${first}). 이 명령은 요청을 바꾸지 않았습니다.`);
	expect(stderr).toContain('까닭을 해결한 뒤 이 명령을 다시 실행하세요.');
	expect(stderr).not.toContain('hub request show');
}, 60_000);

it('--take가 저장하라고 보낸 답을 잃으면 요청을 넘기지 않고, 상태에 따라 할 일을 알린다', async () => {
	const rows = [made(first, 1, '글')];
	const { root } = await deckCommands({ ...base, ...files(...rows) });
	const hub = await statusHub(rows, () => {}, true);
	const { code, stdout, stderr } = await runHub(['request', 'wait', '--take'], root, hub.url);
	expect({ code, stdout, stored: hub.stored.get(first)?.status }).toEqual({ code: 1, stdout: '', stored: 'doing' });
	expect(stderr).toContain(`요청을 받았는지 확인하지 못해 넘기지 않습니다. hub request show ${first} --deck talk 명령으로 상태를 확인하세요.`);
	expect(stderr).toContain(`hub request reply talk ${first} --status doing`);
	expect(stderr).toContain('다른 에이전트도 받고 있거나 그런지 모르면 고치지 말고 요청자에게 알리세요.');
	expect(stderr).not.toContain('바꾸지 않았습니다');
}, 60_000);

it('쓰는 법이 틀리면 2, 없는 덱이나 작업 사본 밖이면 1로 끝난다', async () => {
	const { root, live } = await deckCommands(base);
	for (const args of [['--timeout', '0'], ['--timeout', '61'], ['--timeout', '1.5'], ['--deck', '../a'], ['talk'], ['--every']]) {
		expect(await runHub(['request', 'wait', ...args], root)).toMatchObject({ code: 2, stdout: '' });
	}
	expect(await runHub(['request', 'wait', '--deck', 'none'], root)).toMatchObject({ code: 1, stderr: expect.stringContaining('없는 덱입니다 (none)') });
	expect(await runHub(['request', 'wait'], join(live, '..'))).toMatchObject({ code: 1, stderr: expect.stringContaining('작업 사본에서 실행하세요') });
}, 60_000);

it('번호로 가리킨 물체와 영역, 물체 하나를 가리킨 요청의 자료를 적는다', async () => {
	const object = {
		name: '막대', id: 'b3', data: { value: '3' }, from: '/points/2',
		code: { file: 'scenes/map/Scene.svelte', line: 7, nth: 2, of: 3, by: [{ file: 'scenes/map/draw.ts', line: 4 }] }
	};
	const told = '막대 b3 · 자료 {"value":"3"} · 덱의 자리 props/points/2 · 코드 scenes/map/Scene.svelte:7 (3개 중 2번째) · 부른 곳 scenes/map/draw.ts:4';
	const marks = [{ n: 1, region: { x: 10, y: 20, w: 30, h: 40 }, object }, { n: 2, region: { x: 1, y: 2, w: 3, h: 4 } }];
	const { root } = await deckCommands({ ...base, ...files(
		made(first, 1, '① 을 ② 로', { target: { segment: 'a', marks } }), made(second, 2, '글', { target: { segment: 'a', region: marks[0].region, object } })
	) });
	const show = async (id: string) => (await runHub(['request', 'show', id], root)).stdout.split('\n');
	const places = '① 영역 · x 10 · y 20 · w 30 · h 40 · 1280×720 화면 기준';
	expect(await show(first)).toEqual(expect.arrayContaining([`① · ${told}`, places, '② 영역 · x 1 · y 2 · w 3 · h 4 · 1280×720 화면 기준']));
	expect(await show(second)).toEqual(expect.arrayContaining([`물체 · ${told}`, places.slice(2)]));
}, 60_000);
