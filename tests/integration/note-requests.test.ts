/** 실제 Git에서 받은 편집권과 덱 판을 사용해 발표자 전용 기록을 읽고 답한다. */
import { createHash, randomUUID } from 'node:crypto';
import { chmod, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { sceneMeta } from '@presentation-hub/scene-kit/core';
import { requestApi } from '../../src/apps/requests.server.ts';
import { edited } from '../../src/platform/editor.server.ts';
import title from '../../src/scenes/title/scene.ts';
import { createWriteService, HUB_COMMAND_VERSION, HUB_COMMAND_VERSION_HEADER } from '../../src/slices/content-landing/index.server.ts';
import { deckReviewApi, deckSaveApi } from '../../src/slices/deck-editing/index.server.ts';
import { listWorkspaces, readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { book, experiment, fixture, format, path } from './deck-save-fixture.ts';

const local = 'http://127.0.0.1:3679';
const tail = 'https://device.team.ts.net';
const first = { 'tailscale-user-login': 'first@example.invalid', 'x-forwarded-for': '100.64.1.2', 'tailscale-user-name': 'Kim' };
const second = { ...first, 'tailscale-user-login': 'second@example.invalid' };
const draft = { segment: 0, beat: 1, field: 'beatNotes', start: 2, end: 4, scope: 'both', prompt: '대본을 줄여요' };
const slide = { ...book.segments[0], notes: '슬라이드 대본', beats: [{ at: 0.5, notes: '이 😀 문장' }] };
const original = { ...book, segments: [slide] };

/** 외부 호출에서 쓸 수 있는 헤더만 바꾸어 같은 훅과 서비스에 요청한다. */
function call(
	run: (request: Request) => Promise<Response>, origin: string, headers: Record<string, string>, body?: object | string
) {
	const request = new Request(origin + '/api/decks/book/note-requests', {
		headers: { 'content-type': 'application/json', origin, ...headers }, method: body === undefined ? 'GET' : 'POST',
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
	return edited(request, () => run(request));
}

/** 실제 저장소 한 곳에 연결한 화면과 명령을 열고, 삭제 복원의 시간을 직접 지정한다. */
async function open(segments = original.segments) {
	const repo = await fixture();
	await writeFile(join(repo.root, path), format({ ...original, segments }));
	await repo.git('commit', '-qam', '발표할 덱');
	const scenes = async () => ({ scenes: [sceneMeta(title)] });
	const dataDir = join(repo.dir, 'data');
	let now = 100_000;
	const writes = createWriteService({ hubRoot: HUB, contentRoot: repo.root }, {
		readCheckout, listWorkspaces, validate: async () => true,
		decks: { ...deckSaveApi(scenes, scenes), noteScenes: { live: scenes, workspace: scenes }, workspaceChanged() {}, workspaceSaved() {} },
		review: { ...deckReviewApi(scenes), build: async () => ({ failed: false, settled: true, built: { now: '', next: '' }, scenes: [] }) },
		requests: { ...requestApi(HUB), changed() {}, workspaceChanged() {}, workspaceListChanged() {} },
		experiments: {
			delayMs: 120_000, prepare: async () => true, authoring: async (commit) => ({ state: 'checked', commit, errors: [] }),
			builds: { pause: async () => {}, resume: async () => {}, errors: async () => [] }
		}
	}, { testResources: false, localOrigin: local, noteRequests: { dataDir, now: () => now } });
	repo.close.push(writes.close);
	await writes.ready;
	const browser = (headers: Record<string, string>, body?: object | string, name?: string, id = 'book', origin = tail) =>
		call((request) => writes.noteRequests(request, { name, id }), origin, headers, body);
	const checkout = { root: repo.root, branch: 'main', deck: 'book',
		repository: createHash('sha256').update(join(repo.root, '.git')).digest('hex') };
	const agent = (change: object, headers: Record<string, string> = {}) =>
		call(writes.noteCommand, local, { [HUB_COMMAND_VERSION_HEADER]: HUB_COMMAND_VERSION, ...headers }, { ...checkout, ...change });
	const deck = (headers: Record<string, string> = {}, body?: object) =>
		call((request) => writes.decks(request, { id: 'book' }), local, headers, body);
	const save = async (tag: string | null, next: object[]) => {
		const saved = await writes.decks(new Request(local + '/api/decks/book', {
			method: 'PUT', headers: { origin: local, 'content-type': 'application/json', 'if-match': tag ?? '' },
			body: JSON.stringify({ ...original, segments: next })
		}), { id: 'book' });
		expect(saved.status, await saved.text()).toBe(204);
		return saved.headers.get('etag');
	};
	const tag = (await deck()).headers.get('etag');
	const send = { action: 'send', id: randomUUID(), tag, draft };
	return { ...repo, writes, browser, send, agent, deck, save, dataDir, advance: (ms: number) => { now += ms; } };
}

it('동명이인·로컬·다른 덱·공동 요청을 분리하고, 덱이나 Git에 남기지 않는다', async () => {
	const { browser, send, writes, head, dataDir } = await open();
	const before = await head();
	const sent = await browser(first, send);
	expect(sent.status).toBe(200);
	expect(sent.headers.get('cache-control')).toBe('no-store');
	expect(await sent.json()).toMatchObject({ items: [
		{ ...draft, revision: 1, state: 'pending', author: 'Kim', source: '이 😀 문장', props: { title: '처음' }, tag: send.tag }
	] });
	const renamed = { ...first, 'tailscale-user-name': 'Other' };
	const row = await (await browser(renamed, send)).json();
	expect(row.items).toHaveLength(1);
	expect(row.items[0].author).toBe('Kim');
	expect(JSON.stringify(row)).not.toContain('@example.invalid');
	expect(await (await browser(second)).json()).toMatchObject({ items: [] });
	expect(await (await browser(first, undefined, undefined, 'article')).json()).toMatchObject({ items: [] });
	expect(await (await browser({}, undefined, undefined, 'book', local)).json()).toMatchObject({ items: [] });
	expect((await browser(second, { id: send.id, revision: 1, action: 'delete' })).status).toBe(404);
	const shared = await call((request) => writes.requests(request, {}), tail, first);
	expect((await shared.json()).requests).toEqual([]);
	expect(await head()).toBe(before);
	const dir = join(dataDir, 'note-requests');
	const file = join(dir, (await readdir(dir))[0]);
	expect((await stat(dir)).mode & 0o777).toBe(0o700);
	expect((await stat(file)).mode & 0o777).toBe(0o600);
	expect(await readFile(file, 'utf8')).not.toContain('@example.invalid');
	await chmod(file, 0o644);
	expect((await browser(first)).status).toBe(503);
});

it('신원을 모르는 프록시·위조한 출처·임의 작성자·중복 필드·잘못된 범위를 거부한다', async () => {
	const { browser, send, agent } = await open();
	const impostors: Record<string, string>[] = [{}, { 'x-forwarded-for': '100.64.1.2' }, { ...first, origin: 'https://elsewhere.invalid' }];
	for (const headers of impostors) {
		expect((await browser(headers, send)).status).toBe(403);
	}
	expect((await browser(first, send, undefined, 'book', local)).status).toBe(403);
	expect((await browser({ 'x-real-ip': '100.64.1.1' }, undefined, undefined, 'book', local)).status).toBe(403);
	expect((await browser({ ...first, 'sec-fetch-dest': 'document' })).status).toBe(403);
	expect((await browser({ ...first, 'sec-fetch-site': 'cross-site' })).status).toBe(403);
	expect((await browser(first, send, undefined, 'book', 'https://other.example.invalid')).status).toBe(403);
	expect((await browser(first, { ...send, author: 'Kim' })).status).toBe(400);
	expect((await browser(first, '{"action":"edit",' + JSON.stringify(send).slice(1))).status).toBe(400);
	expect((await browser(first, 'x'.repeat(65537))).status).toBe(413);
	for (const change of [{ segment: 1 }, { beat: 2 }, { start: 3 }, { end: 99 }]) {
		expect((await browser(first, { ...send, draft: { ...draft, ...change } })).status).toBe(422);
	}
	expect((await browser(first, { ...send, tag: '"' + '0'.repeat(64) + '"' })).status).toBe(412);
	expect((await browser({}, send, undefined, 'book', local)).status).toBe(200);
	const proxied: Record<string, string>[] = [first, { 'sec-fetch-site': 'same-origin' }, { 'x-forwarded-port': '443' }];
	for (const headers of proxied) {
		expect((await agent({ action: 'take' }, headers)).status).toBe(403);
	}
	expect((await agent({ action: 'take' }, { [HUB_COMMAND_VERSION_HEADER]: 'old' })).status).toBe(409);
	for (const bad of [{ root: '/' }, { repository: 'a'.repeat(64) }]) {
		expect((await agent({ action: 'take', ...bad })).status).toBe(403);
	}
});

it('대기 중인 판만 고치고 30초 안에만 되돌리며 만료 후 같은 번호로 재등록하지 않는다', async () => {
	const { browser, send, advance, agent } = await open();
	const { id } = send;
	expect((await browser(first, send)).status).toBe(200);
	const edit = { ...send, action: 'edit', revision: 1, draft: { ...draft, prompt: '다시' } };
	expect((await browser(first, { ...edit, draft: { ...draft, start: 0 } })).status).toBe(409);
	const edited = await browser({ ...first, 'tailscale-user-name': 'New' }, edit);
	expect(await edited.json()).toMatchObject({ items: [{ revision: 2, author: 'Kim', prompt: '다시' }] });
	expect((await browser(first, { action: 'delete', id, revision: 1 })).status).toBe(412);
	expect((await browser(first, { action: 'delete', id, revision: 2 })).status).toBe(200);
	expect((await agent({ action: 'show', id })).status).toBe(404);
	advance(29_999);
	expect((await browser(first, { action: 'undo', id, revision: 3 })).status).toBe(200);
	expect((await browser(first, { action: 'delete', id, revision: 4 })).status).toBe(200);
	advance(30_000);
	expect((await browser(first, { action: 'undo', id, revision: 5 })).status).toBe(404);
	expect((await browser(first, send)).status).toBe(409);
	expect(await (await browser(first)).json()).toMatchObject({ items: [] });
});

it('번호가 사용 불가할 때 삭제 기한이나 다른 계정 상태를 구별하지 않고 새 번호만 접수한다', async () => {
	const { browser, send, advance } = await open();
	const unavailable = async (viewer: typeof first) => {
		const response = await browser(viewer, send);
		expect(response.status).toBe(409);
		return response.json();
	};
	expect((await browser(first, send)).status).toBe(200);
	const blocked = await unavailable(second);
	expect(blocked).toEqual({ code: 'note-id-unavailable', message: expect.any(String) });
	const different = await browser(first, { ...send, draft: { ...draft, prompt: '다른 내용' } });
	expect(different.status).toBe(409);
	expect(await different.json()).not.toHaveProperty('code');
	expect((await browser(first, { action: 'delete', id: send.id, revision: 1 })).status).toBe(200);
	expect(await unavailable(second)).toEqual(blocked);
	expect(await unavailable(first)).toEqual(blocked);
	const replacement = { ...send, id: randomUUID() };
	expect(await (await browser(first, replacement)).json()).toMatchObject({ items: [
		{ id: send.id, state: 'deleted' }, { id: replacement.id, state: 'pending' }
	] });
	advance(30_000);
	expect(await unavailable(first)).toEqual(blocked);
	expect(await unavailable(second)).toEqual(blocked);
	expect(await (await browser(first, replacement)).json()).toMatchObject({ items: [{ id: replacement.id, state: 'pending' }] });
	expect(await (await browser(second)).json()).toMatchObject({ items: [] });
});

it('동시에 하나만 받고, 선택 글과 기존 글 칸만 제안하며 저장된 판과 같은 노트만 반영 처리한다', async () => {
	const { browser, send, agent, head, writes } = await open();
	const { id } = send;
	const before = await head();
	expect((await browser(first, send)).status).toBe(200);
	const taken = await Promise.all([agent({ action: 'take' }), agent({ action: 'take' })]);
	const items = await Promise.all(taken.map(async (response) => (await response.json()).item));
	expect(items.filter(Boolean)).toMatchObject([{ id, state: 'doing', revision: 2 }]);
	expect(items).toContain(null);
	expect((await agent({ action: 'take', id })).status).toBe(409);
	expect((await browser(first, { action: 'dismiss', id, revision: 2 })).status).toBe(409);
	const reply = { action: 'reply', id, revision: 2, proposal: { reason: '자연스럽게', note: '짧은', props: { title: '새 제목' } } };
	expect((await agent({ ...reply, revision: 1 })).status).toBe(412);
	expect((await agent({ ...reply, proposal: { reason: '추가', props: { newProp: '안 됨' } } })).status).toBe(422);
	const answered = await agent(reply);
	expect(await answered.json()).toMatchObject({ item: { revision: 3, state: 'reply', proposal: { note: '이 짧은 문장' } } });
	expect((await agent({ ...reply, revision: 3 })).status).toBe(409);
	expect(await head()).toBe(before);
	const ack = { action: 'applied', applied: 'note', id, revision: 3 };
	expect((await browser(first, { ...ack, tag: send.tag })).status).toBe(412);
	const saved = await writes.decks(new Request(local + '/api/decks/book', {
		method: 'PUT', headers: { origin: local, 'content-type': 'application/json', 'if-match': send.tag ?? '' },
		body: JSON.stringify({ ...original, segments: [{ ...slide, beats: [{ at: 0.5, notes: '이 짧은 문장' }] }] })
	}), { id: 'book' });
	expect(saved.status).toBe(204);
	const tag = saved.headers.get('etag');
	expect((await browser(first, { ...ack, applied: 'both', tag })).status).toBe(412);
	expect((await browser(first, { ...ack, tag })).status).toBe(200);
	expect(await (await browser(first, { ...ack, tag })).json()).toMatchObject({ items: [{ revision: 4, state: 'applied', applied: 'note' }] });
});

it('허브가 맡은 사본만 열고, 인계하면 같은 덱과 요청 번호가 있어도 더는 읽거나 받을 수 없다', async () => {
	const { root, browser, agent, send, writes } = await open();
	const tree = await experiment(root);
	const here = { root: tree.root, branch: tree.branch };
	expect((await browser(first, send, tree.branch)).status).toBe(200);
	expect(await (await browser(first)).json()).toMatchObject({ items: [] });
	expect((await agent({ action: 'show', id: send.id })).status).toBe(404);
	expect((await agent({ action: 'show', id: send.id, branch: tree.branch })).status).toBe(403);
	expect((await agent({ action: 'peek', id: send.id, ...here })).status).toBe(200);
	const transfer = await call(writes.experiment, local, { [HUB_COMMAND_VERSION_HEADER]: HUB_COMMAND_VERSION },
		{ action: 'try', name: tree.branch });
	expect(transfer.status).toBe(200);
	expect((await browser(first, undefined, tree.branch)).status).toBe(403);
	expect((await agent({ action: 'take', ...here })).status).toBe(403);
});

it('노트와 화면의 범위, 재요청을 고칠 권한과 다른 판에서 온 답을 각각 거른다', async () => {
	const { browser, send, agent, writes } = await open();
	const { id } = send;
	const sendNote = { ...send, draft: { ...draft, scope: 'note' } };
	expect((await browser(first, sendNote)).status).toBe(200);
	expect((await agent({ action: 'take', id })).status).toBe(200);
	const reply = { action: 'reply', id, revision: 2 };
	for (const proposal of [{ reason: '그대로', note: '😀' }, { reason: '범위 밖', props: { title: '가' } }]) {
		expect((await agent({ ...reply, proposal })).status).toBe(422);
	}
	const proposal = { reason: '교체', note: '표현' };
	expect((await agent({ ...reply, proposal })).status).toBe(200);
	const follow = { ...send, id: randomUUID(), draft: { ...draft, parent: id, scope: 'screen' } };
	expect((await browser(second, follow)).status).toBe(404);
	expect((await browser(first, follow)).status).toBe(200);
	expect((await browser(first, { ...send, action: 'edit', id: follow.id, revision: 1 })).status).toBe(409);
	const edit = { ...follow, action: 'edit', revision: 1 };
	for (const change of [{ parent: randomUUID() }, { field: 'notes' }, { start: 0, end: 0 }]) {
		expect((await browser(first, { ...edit, draft: { ...follow.draft, ...change } })).status).toBe(409);
	}
	expect((await browser(first, { ...edit, draft: { ...follow.draft, prompt: '제목부터' } })).status).toBe(200);
	expect((await browser(first, { action: 'delete', id: follow.id, revision: 2 })).status).toBe(200);
	expect((await browser(first, { action: 'undo', id: follow.id, revision: 3 })).status).toBe(200);
	const taken = await agent({ action: 'take', id: follow.id });
	expect(await taken.json()).toMatchObject({ item: { ...follow.draft, prompt: '제목부터', source: '이 😀 문장', revision: 5 } });
	expect((await browser(first, { ...edit, revision: 5 })).status).toBe(409);
	const answer = { ...reply, id: follow.id, revision: 5 };
	expect((await agent({ ...answer, proposal })).status).toBe(422);
	const saved = await writes.decks(new Request(local + '/api/decks/book', {
		method: 'PUT', headers: { origin: local, 'content-type': 'application/json', 'if-match': send.tag ?? '' },
		body: JSON.stringify({ ...original, segments: [{ ...slide, props: { title: '수정됨' } }] })
	}), { id: 'book' });
	expect(saved.status).toBe(204);
	const screen = { reason: '맞춰 바꿈', props: { title: '바뀔 제목' } };
	expect((await agent({ ...answer, proposal: screen })).status).toBe(412);
	expect(await (await browser(first)).json()).toMatchObject({ items: [
		{ id, state: 'reply', stale: true }, { id: follow.id, state: 'doing', stale: true }
	] });
	expect((await browser(first, { action: 'applied', applied: 'note', id, revision: 3, tag: saved.headers.get('etag') })).status).toBe(412);
});

it('실제 허브를 다시 띄워도 세 HTTP 입구의 접근 검사와 실험의 비공개 요청을 유지한다', async () => {
	const { start, dir, root } = await fixture();
	const tree = await experiment(root);
	const env = { HUB_DATA_DIR: join(dir, 'hub-data') };
	const hub = await start(undefined, env);
	const location = '/api/w/' + tree.branch + '/decks/book';
	const endpoint = location + '/note-requests';
	const id = randomUUID();
	const tag = (await fetch(hub.url + location, { method: 'HEAD' })).headers.get('etag');
	const body = JSON.stringify({ action: 'send', id, tag, draft: { ...draft, beat: 0, field: 'notes', start: 0, end: 0 } });
	const headers = { origin: hub.url, 'content-type': 'application/json' };
	const sent = await fetch(hub.url + endpoint, { method: 'POST', headers, body });
	expect(sent.status, await sent.text()).toBe(200);
	await hub.close();
	const again = await start(undefined, env);
	const records = await fetch(again.url + endpoint);
	expect(records.headers.get('cache-control')).toBe('no-store');
	expect(await records.json()).toMatchObject({ items: [{ id, prompt: draft.prompt, revision: 1 }] });
	const localList = await fetch(again.url + '/api/decks/book/note-requests');
	expect(await localList.json()).toMatchObject({ items: [] });
	const proxy = { 'x-forwarded-for': '100.64.1.1', origin: again.url, 'content-type': 'application/json' };
	for (const route of [endpoint, '/api/decks/book/note-requests']) {
		for (const method of ['GET', 'POST']) {
			const result = await fetch(again.url + route, { method, headers: proxy, body: method === 'POST' ? body : undefined });
			expect(result.status).toBe(403);
			expect(await result.text()).not.toContain(draft.prompt);
		}
	}
	const command = await fetch(again.url + '/api/hub/note-request', {
		headers: { ...proxy, [HUB_COMMAND_VERSION_HEADER]: HUB_COMMAND_VERSION }, method: 'POST', body: '{}'
	});
	expect(command.status).toBe(403);
	expect(again.output()).not.toContain(draft.prompt);
});

it('회수·재접수 때 이전 답을 거절하고 작업 중 취소를 되돌리면 대기 상태에서 다시 시작한다', async () => {
	const { browser, send, agent, head } = await open();
	const { id } = send;
	const before = await head();
	const change = (action: string, revision: number) => browser(first, { action, revision, id });
	const answer = (revision: number) => agent({ action: 'reply', id, revision, proposal: { outcome: 'unchanged', reason: '그대로 읽으세요.' } });
	expect((await browser(first, send)).status).toBe(200);
	expect((await change('release', 1)).status).toBe(409);
	expect((await agent({ action: 'take', id })).status).toBe(200);
	expect(await (await change('release', 2)).json()).toMatchObject({ items: [{ state: 'pending', revision: 3 }] });
	expect((await agent({ action: 'take', id })).status).toBe(200);
	expect((await answer(2)).status).toBe(412);
	expect((await change('delete', 4)).status).toBe(200);
	expect(await (await change('undo', 5)).json()).toMatchObject({ items: [{ state: 'pending', revision: 6 }] });
	expect((await answer(4)).status).toBe(412);
	expect((await agent({ action: 'take', id })).status).toBe(200);
	expect(await (await answer(7)).json()).toMatchObject({ item: { state: 'reply', revision: 8, proposal: { outcome: 'unchanged' } } });
	expect((await browser(first, { action: 'applied', revision: 8, id, tag: send.tag, applied: 'note' })).status).toBe(412);
	expect(await (await change('dismiss', 8)).json()).toMatchObject({ items: [] });
	expect((await change('undo', 9)).status).toBe(404);
	expect((await browser(first, send)).status).toBe(409);
	expect(await head()).toBe(before);
});

it('한 장의 노트를 저장하고 다른 장을 옮겨도 같은 구간과 진행도의 대기·작업·답이 이어진다', async () => {
	const slides = ['a', 'b', 'c', 'd'].map((id) => ({ ...slide, id }));
	const { browser, send, agent, save } = await open(slides);
	const ids = slides.map(() => randomUUID());
	const answer = (id: string) => agent({ action: 'reply', id, revision: 2, proposal: { reason: '줄임', note: '다른' } });
	for (const [segment, id] of ids.entries()) {
		expect((await browser(first, { ...send, id, draft: { ...draft, segment } })).status).toBe(200);
		if (segment < 3) expect((await agent({ action: 'take', id })).status).toBe(200);
		if (segment < 2) expect((await answer(id)).status).toBe(200);
	}
	const changed = { ...slide, beats: [{ at: 0.5, notes: '이 다른 문장' }] };
	const moved = { ...slides[1], beats: [{ at: 0.2, notes: '이 😀 문장' }, ...slide.beats] };
	const tag = await save(send.tag, [changed, slides[2], moved, slides[3]]);
	const applied = await browser(first, { action: 'applied', id: ids[0], tag, revision: 3, applied: 'note' });
	const position = { segmentId: 'b', segment: 2, beat: 2, progress: 0.5, revision: 3, tag, stale: false };
	expect(await applied.json()).toMatchObject({ items: [
		{ state: 'applied', stale: false }, position, { state: 'doing', segment: 1, tag, stale: false },
		{ state: 'pending', revision: 1, tag, stale: false }
	] });
	expect(await (await agent({ action: 'show', id: ids[1] })).json()).toMatchObject({ item: position });
	expect(await (await answer(ids[2])).json()).toMatchObject({ item: { state: 'reply', segment: 1, tag } });
	expect(await (await agent({ action: 'take' })).json()).toMatchObject({ item: { id: ids[3], tag } });
	const follow = { ...send, tag, id: randomUUID(), draft: { ...draft, segment: 2, beat: 2, parent: ids[1] } };
	for (const bad of [{ segment: 1, beat: 1 }, { beat: 1 }, { field: 'notes' }, { start: 0, end: 0 }]) {
		expect((await browser(first, { ...follow, draft: { ...follow.draft, ...bad } })).status).toBe(409);
	}
	expect((await browser(first, follow)).status).toBe(200);
	expect((await browser(first, { action: 'dismiss', revision: 3, id: ids[1] })).status).toBe(409);
	const dropped = await save(tag, [changed, slides[2], slides[3]]);
	expect(await (await agent({ action: 'show', id: ids[1] })).json()).toMatchObject({ item: { missing: true, stale: true } });
	expect((await browser(first, { ...follow, tag: dropped, id: randomUUID(), draft: { ...follow.draft, beat: 1 } })).status).toBe(409);
});

it('다듬은 전문과 화면 일부는 저장한 값과 원래의 선택을 모두 확인하고 같은 확인만 다시 받는다', async () => {
	const { browser, send, agent, save, head } = await open();
	const { id } = send;
	const context = { before: '도입 질문', after: '해설' };
	const proposal = { note: '짧은', reason: '줄여요', props: { title: '바꿈' }, context };
	expect((await browser(first, send)).status).toBe(200);
	expect((await agent({ action: 'take', id })).status).toBe(200);
	expect((await agent({ action: 'reply', revision: 2, id, proposal })).status).toBe(200);
	const accepted = { note: '이 다른 문장', props: { title: '내 제목' } };
	const ack = { action: 'applied', applied: 'both', id, revision: 3, accepted };
	const next = { ...slide, props: accepted.props };
	const commit = (tag: string | null, notes: string) => save(tag, [{ ...next, beats: [{ at: 0.5, notes }] }]);
	const wrong = { ...accepted, note: '다른 문장' };
	const invalid = await commit(send.tag, wrong.note);
	expect((await browser(first, { ...ack, tag: invalid, accepted: wrong })).status).toBe(412);
	const tag = await commit(invalid, accepted.note);
	const before = await head();
	for (const bad of [undefined, {}, wrong, { note: accepted.note }, { ...accepted, props: { other: '없음' } }]) {
		expect((await browser(first, { ...ack, tag, accepted: bad })).status).toBe(412);
	}
	for (let attempt = 0; attempt < 2; attempt++) {
		const result = await browser(first, { ...ack, tag });
		expect(await result.json()).toMatchObject({ items: [{
			revision: 4, state: 'applied', stale: false, proposal: { ...proposal, note: '이 짧은 문장' }
		}] });
	}
	expect((await browser(first, { ...ack, tag, accepted: wrong })).status).toBe(412);
	expect(await head()).toBe(before);
});

it('질문에 이어진 요청은 이전 답을 유지하며 대상 문장이 달라지면 다시 선택해야 한다', async () => {
	const { browser, send, agent, save } = await open();
	const { id } = send;
	expect((await browser(first, send)).status).toBe(200);
	expect((await agent({ action: 'take', id })).status).toBe(200);
	const proposal = { outcome: 'question', reason: '무엇을 먼저 말할까요?' };
	expect((await agent({ action: 'reply', id, revision: 2, proposal })).status).toBe(200);
	const tag = await save(send.tag, [{ ...slide, beats: [{ at: 0.5, notes: '새 문장. 새 문장.' }] }]);
	const follow = { ...send, tag, id: randomUUID(), draft: { ...draft, start: 0, end: 0, parent: id } };
	expect((await browser(first, follow)).status).toBe(409);
	expect((await browser(first, { ...follow, draft: { ...follow.draft, start: 6, end: 11 } })).status).toBe(200);
	expect(await (await agent({ action: 'take', id: follow.id })).json()).toMatchObject({
		item: { id: follow.id, parent: id, source: '새 문장. 새 문장.', start: 6, end: 11, stale: false }
	});
	expect(await (await agent({ action: 'show', id })).json()).toMatchObject({ item: { state: 'reply', proposal, stale: true } });
});

it('발표에서 제외한 장의 요청은 덱에 남고 다시 포함하면 같은 요청이 원래 멈춤에 나타난다', async () => {
	const { browser, send, agent, save } = await open();
	expect((await browser(first, send)).ok).toBe(true);
	const tag = await save(send.tag, [{ ...slide, skip: true }]);
	expect(await (await browser(first)).json()).toMatchObject({ items: [], titles: [] });
	expect((await agent({ action: 'show', id: send.id })).status).toBe(404);
	await save(tag, [slide]);
	expect(await (await browser(first)).json()).toMatchObject({ items: [{ id: send.id, segmentId: slide.id, beat: 1 }] });
});
