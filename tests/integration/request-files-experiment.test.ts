/** 에이전트가 파일로 고치는 실험에 화면에서 요청을 남기고, 고치던 채로 답한다. Git과 쓰기 차례, 소유 기록은 실제다. */
import { createHash } from 'node:crypto';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import {
	commandCheckout, HUB_COMMAND_VERSION, HUB_COMMAND_VERSION_HEADER
} from '../../src/slices/content-landing/index.server.ts';
import { format, path } from './deck-save-fixture.ts';
import { deck, name, openChanges, segment } from './changes-fixture.ts';

const origin = 'http://127.0.0.1:3679';
type Open = Awaited<ReturnType<typeof openChanges>>;

/** 같은 공간의 목록과 권한만 읽는 주소를 각각 조회한다. */
async function checkAccess({ writes }: Open, workspace: string | null, expected: { writable: boolean; held: boolean; canCreate?: true }) {
	const url = origin + (workspace === null ? '/api' : '/api/w/' + workspace) + '/requests';
	const target = workspace === null ? {} : { name: workspace };
	const list = await writes.requests(new Request(url), target);
	expect(await list.json()).toEqual({ workspace, ...expected, requests: [] });
	const access = await writes.requests(new Request(url + '?access=1'), target);
	expect(await access.json()).toEqual(expected);
}

it('파일로 고치는 관리 실험에서만 브라우저 편집권 없이 새 요청을 받는다. 인수와 저장 보류도 두 조회에 함께 반영한다', async () => {
	const open = await openChanges();
	await checkAccess(open, name, { writable: false, held: false, canCreate: true });
	await checkAccess(open, null, { writable: true, held: false });
	await open.git('worktree', 'add', '-qb', 'manual', open.root + '.workspaces/manual', 'main');
	await checkAccess(open, 'manual', { writable: false, held: false });
	expect(await open.post('take', (await open.changes()).tag)).toMatchObject({ status: 200 });
	await checkAccess(open, name, { writable: true, held: false });
	await writeFile(join(open.root, 'memo.txt'), '라이브에서 고치는 중');
	await checkAccess(open, name, { writable: false, held: true });
	await checkAccess(open, null, { writable: false, held: true });
});

it('쓰기를 끈 허브는 권한만 조회해도 읽기 전용이다', async () => {
	await checkAccess(await openChanges(undefined, {}, false), null, { writable: false, held: false });
});

/** 발표자 보기가 열어 둔 덱 원문에 대한 강한 ETag를 만든다. */
const tagOf = (text: string) => '"' + createHash('sha256').update(text).digest('hex') + '"';

/** 같은 실험에서 일반 덱과 발표자가 지정한 원문을 읽거나 저장을 시도한다. */
function readDeck({ writes }: Open, workspace = name, init?: RequestInit, id = 'book') {
	return writes.decks(new Request(origin + '/api/w/' + workspace + '/decks/' + id, init), { name: workspace, id });
}

/** 발표 화면처럼 요청을 하나 남긴다 */
async function post({ writes }: Open, target: object, text = '키워 주세요') {
	const url = `/api/w/${name}/requests`;
	const response = await writes.requests(new Request(origin + url, {
		method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ deck: 'book', target, text })
	}), { name });
	return { status: response.status, body: await response.json() };
}
/** hub request reply 가 보내는 두 물음을 차례로 보낸다. 답이 없으면 hub request wait --take 처럼 진행 중으로 바꾼다 */
async function reply({ writes, work }: Open, id: string, text?: string, replace = false) {
	const found = await commandCheckout(work, process.env);
	if (!found?.checkout) throw new Error('작업 사본이 아니다');
	const send = async (more: object, tag?: string) => writes.requestReply(new Request(origin + '/api/hub/request', {
		method: 'POST',
		headers: { origin, 'content-type': 'application/json', [HUB_COMMAND_VERSION_HEADER]: HUB_COMMAND_VERSION, ...(tag && { 'if-match': tag }) },
		body: JSON.stringify({ branch: name, root: work, repository: found.checkout.repository, deck: 'book', id, ...more })
	}));
	const read = await send({ action: 'read' });
	expect(read.status).toBe(200);
	const response = await send({ action: 'reply', ...(replace && { replace }), ...(text === undefined ? { status: 'doing' } : { status: 'done', reply: text }) }, read.headers.get('etag') ?? '');
	return { status: response.status, body: await response.json() };
}
/** 최근 커밋부터 제목과 바뀐 파일 */
const commits = async ({ trial }: Open, count: number) => {
	const list = await trial('log', `-${count}`, '--name-only', '--format=%x00%s');
	return list.split('\0').slice(1).map((entry) => entry.split('\n').filter(Boolean)).map(([title, ...files]) => ({ title, files }));
};

it('고치던 파일을 먼저 저장하고 그 위에 요청 파일만 더한다. 방금 만든 슬라이드도 번호와 함께 가리킨다', async () => {
	const open = await openChanges();
	const { work, trial, notices } = open;
	const changed = format(deck(segment('a'), segment('b'), segment('c'), segment('new')));
	await writeFile(join(work, path), changed);
	const committed = await readDeck(open);
	expect(await committed.text()).not.toBe(changed);
	const headers = { 'x-presenter-tag': tagOf(changed) };
	const presented = await readDeck(open, name, { headers });
	expect(presented.status).toBe(200);
	expect(presented.headers.get('etag')).toBe(tagOf(changed));
	expect(presented.headers.get('x-deck-owner')).toBe('files');
	expect(presented.headers.get('x-deck-writable')).toBe('0');
	expect(await presented.text()).toBe(changed);
	const previous = committed.headers.get('etag') ?? '';
	expect((await readDeck(open, name, { method: 'HEAD', headers })).headers.get('etag')).toBe(previous);
	expect((await readDeck(open, name, { headers: { 'x-presenter-tag': previous } })).status).toBe(412);
	const put = await readDeck(open, name, {
		method: 'PUT', headers: { ...headers, origin, 'content-type': 'application/json', 'if-match': previous }, body: changed
	});
	expect(put.status).toBe(403);
	const marks = [{ n: 1, region: { x: 10, y: 20, w: 30, h: 40 }, object: { name: '막대', from: '/title', code: { file: 'scenes/title/index.ts', line: 3 } } }];
	const saved = await post(open, { segment: 'new', marks }, '① 을 키워 주세요');
	expect(saved).toMatchObject({ status: 201, body: { status: 'open', text: '① 을 키워 주세요', target: { segment: 'new', marks } } });
	const file = `decks/book/requests/${saved.body.id}.json`;
	expect(await commits(open, 2)).toEqual([{ title: `요청 등록 ${saved.body.id}`, files: [file] }, { title: expect.any(String), files: [path] }]);
	expect(JSON.parse(await readFile(join(work, file), 'utf8'))).toEqual(saved.body);
	expect(await trial('status', '--porcelain')).toBe('');
	expect(notices).toEqual([{ deck: 'book', id: saved.body.id }]);
});

it('아직 커밋에 없는 덱은 발표자 보기가 지정한 원문과 맞을 때만 읽고 파일 변경 뒤에는 거절한다', async () => {
	const open = await openChanges();
	const text = format({ ...deck(segment('new')), id: 'fresh' });
	const file = 'decks/fresh/deck.json';
	const headers = { 'x-presenter-tag': tagOf(text) };
	await open.put(open.work, { [file]: text });
	expect((await readDeck(open, name, {}, 'fresh')).status).toBe(404);
	const result = await readDeck(open, name, { headers }, 'fresh');
	expect(result.status).toBe(200);
	expect(result.headers.get('x-deck-writable')).toBe('0');
	expect(await result.text()).toBe(text);
	await open.put(open.work, { [file]: text + '\n' });
	expect((await readDeck(open, name, { headers }, 'fresh')).status).toBe(412);
	expect((await readDeck(open, name, {}, 'fresh')).status).toBe(404);
});

it('라이브 폴더에 검토할 변경이 있어도 파일로 고치는 실험의 요청은 남기고 받고 답한다', async () => {
	const open = await openChanges();
	await writeFile(join(open.root, 'memo.txt'), '라이브에서 고치는 중');
	await checkAccess(open, name, { writable: false, held: false, canCreate: true });
	const read = await readDeck(open);
	expect(read.status).toBe(200);
	expect(read.headers.get('x-deck-writable')).toBe('0');
	expect(read.headers.get('x-deck-owner')).toBe('files');
	expect(read.headers.has('x-deck-held')).toBe(false);
	const saved = await post(open, { segment: 'a' });
	expect(saved).toMatchObject({ status: 201 });
	expect(await reply(open, saved.body.id)).toMatchObject({ status: 200, body: { request: { status: 'doing' } } });
	expect(await reply(open, saved.body.id, '키웠습니다')).toMatchObject({ status: 200, body: { request: { status: 'done', reply: '키웠습니다' } } });
});

it.each([true, false])('직접 만든 작업 사본은 쓰기 설정(%s)과 무관하게 파일 편집 실험으로 알리지 않는다', async (writer) => {
	const open = await openChanges(undefined, {}, writer);
	await open.git('worktree', 'add', '-q', '-b', 'manual', join(open.dir, 'manual'));
	const changed = format(deck(segment('new')));
	await writeFile(join(open.dir, 'manual', path), changed);
	const read = await readDeck(open, 'manual', { headers: { 'x-presenter-tag': tagOf(changed) } });
	expect(read.status).toBe(200);
	expect(await read.text()).not.toBe(changed);
	expect(read.headers.get('x-deck-writable')).toBe('0');
	expect(read.headers.has('x-deck-owner')).toBe(false);
});

it('새 장면을 반쯤 만든 때에도 슬라이드의 요청은 남기고 화면에서 읽고 받고 답한다. 장면을 가리킨 요청은 없는 장면이라고 하지 않는다', async () => {
	const open = await openChanges();
	// 두 방식의 파일이 함께 있어 장면 목록을 읽지 못한다
	await open.put(open.work, { 'scenes/new/scene.ts': '', 'scenes/new/Scene.svelte': '', 'scenes/new/mount.ts': '' });
	const saved = await post(open, { segment: 'a' });
	expect(saved).toMatchObject({ status: 201 });
	const { id } = saved.body;
	expect(await reply(open, id)).toMatchObject({ status: 200, body: { request: { status: 'doing' } } });
	const shown = await open.writes.requests(new Request(`${origin}/api/w/${name}/requests/decks/book/${id}`), { name, deck: 'book', id });
	expect({ status: shown.status, body: await shown.json() }).toMatchObject({ status: 200, body: { id, status: 'doing' } });
	expect(await reply(open, id, '키웠습니다')).toMatchObject({ status: 200, body: { request: { status: 'done' } } });
	expect(await post(open, { scene: 'title' })).toMatchObject({ status: 422, body: { issues: [{ rule: 'request-target', message: '장면 목록을 읽지 못해 대상을 확인할 수 없다' }] } });
});

it('허브가 고치는 실험의 요청은 라이브 폴더에 검토할 변경이 있는 동안 받지 않는다', async () => {
	const open = await openChanges();
	expect(await open.post('take', (await open.changes()).tag)).toMatchObject({ status: 200 });
	await writeFile(join(open.root, 'memo.txt'), '라이브에서 고치는 중');
	const read = await readDeck(open);
	expect(read.status).toBe(200);
	expect(read.headers.get('x-deck-writable')).toBe('0');
	expect(read.headers.get('x-deck-held')).toBe('live');
	expect(read.headers.has('x-deck-owner')).toBe(false);
	expect((await post(open, { segment: 'a' })).status).toBe(409);
	expect(await open.requests()).toEqual([]);
	await rm(join(open.root, 'memo.txt'));
	expect((await post(open, { segment: 'a' })).status).toBe(201);
});

it('없는 슬라이드나 고치다 깨진 덱이면 거절하고 고치던 파일은 그대로 둔다', async () => {
	const open = await openChanges();
	expect(await post(open, { segment: 'gone' })).toMatchObject({ status: 422, body: { issues: [{ rule: 'request-target' }] } });
	const broken = '{ "v": 1,';
	await writeFile(join(open.work, path), broken);
	expect((await post(open, { segment: 'a' })).status).toBe(422);
	expect(await readFile(join(open.work, path), 'utf8')).toBe(broken);
	expect(await open.requests()).toEqual([]);
});

it('고치던 채로 답해도 고친 파일부터 저장하고 답을 남긴다', async () => {
	const open = await openChanges();
	const { body: { id } } = await post(open, { segment: 'a' });
	const next = format(deck(segment('a', '더 큰 제목'), segment('b'), segment('c')));
	await writeFile(join(open.work, path), next);
	expect(await reply(open, id, '키웠습니다')).toMatchObject({ status: 200, body: { state: 'saved', request: { status: 'done', reply: '키웠습니다' } } });
	expect(await commits(open, 2)).toEqual([
		{ title: `요청 상태와 답 저장 ${id}`, files: [`decks/book/requests/${id}.json`] }, { title: expect.any(String), files: [path] }
	]);
	expect(await readFile(join(open.work, path), 'utf8')).toBe(next);
	expect(await open.trial('status', '--porcelain')).toBe('');
});

it('실험의 답은 자동 저장처럼 내용 전체를 검사하지 않고 남긴다. 이어서 답해도 요청 파일만 바뀐다', async () => {
	const open = await openChanges();
	const { body: { id } } = await post(open, { segment: 'a' });
	for (const text of ['키웠습니다', '더 키웠습니다']) {
		const replacing = text === '더 키웠습니다';
		if (replacing) expect(await reply(open, id, text)).toMatchObject({ status: 409 });
		expect(await reply(open, id, text, replacing)).toMatchObject({ status: 200, body: { request: { status: 'done', reply: text } } });
		expect(await commits(open, 1)).toEqual([{ title: `요청 상태와 답 저장 ${id}`, files: [`decks/book/requests/${id}.json`] }]);
		expect(await open.requests()).toMatchObject([{ id, status: 'done', reply: text }]);
		expect(await open.trial('status', '--porcelain')).toBe('');
	}
	expect(open.validated).toEqual([]);
});

it('고치던 파일을 저장하지 못하면 까닭을 알리고 요청도 답도 남기지 않는다', async () => {
	const open = await openChanges();
	const { body: { id } } = await post(open, { segment: 'a' });
	const before = await open.tip();
	await writeFile(join(open.work, 'memo.txt'), '손수 스테이징한 글');
	await open.trial('add', 'memo.txt');
	const refused = { status: 409, body: { message: expect.stringContaining('스테이징') } };
	expect(await post(open, { segment: 'a' })).toMatchObject(refused);
	expect(await reply(open, id, '키웠습니다')).toMatchObject(refused);
	expect([await open.tip(), await open.trial('diff', '--cached', '--name-only')]).toEqual([before, 'memo.txt\n']);
});

it('화면에서 상태를 바꾸는 일은 여전히 허브가 맡은 실험에서만 한다', async () => {
	const open = await openChanges();
	const { body: { id } } = await post(open, { segment: 'a' });
	const response = await open.writes.requests(new Request(`${origin}/api/w/${name}/requests/decks/book/${id}`, {
		method: 'PUT', headers: { origin, 'content-type': 'application/json', 'if-match': '"' + 'a'.repeat(64) + '"' }, body: JSON.stringify({ status: 'doing' })
	}), { name, deck: 'book', id });
	expect(response.status).toBe(403);
});

it('새 요청을 만든 뒤에도 발표의 권한 조회에는 글이 없고 화면에서 그 요청을 거둘 수 없다', async () => {
	const open = await openChanges();
	const { body: { id } } = await post(open, { segment: 'a' });
	const url = `${origin}/api/w/${name}/requests`;
	const access = await open.writes.requests(new Request(url + '?access=1'), { name });
	expect(await access.json()).toEqual({ writable: false, held: false, canCreate: true });
	const list = await open.writes.requests(new Request(url), { name });
	const { requests: [row] } = await list.json();
	expect(row.id).toBe(id);
	const response = await open.writes.requests(new Request(`${url}/decks/book/${id}`, {
		method: 'DELETE', headers: { origin, 'if-match': row.etag }
	}), { name, deck: 'book', id });
	expect(response.status).toBe(403);
	expect(await open.requests()).toMatchObject([{ id, status: 'open' }]);
});
