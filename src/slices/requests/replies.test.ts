/** 답이 온 것을 알 수 있어야 하고, 이미 본 답은 다시 새것으로 보이지 않아야 한다. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { listSearch, requestView } from './list.client.ts';
import { groupName } from './place.client.ts';
import { checkReplies, listed, newReplies, see, unseen } from './replies.svelte.ts';
import { createRequestClient, type RequestRow } from './request.client.ts';
import { formatRequest, requestPath, type RequestJson } from './request.wire.ts';

const ids = ['467dbaed-428b-4d02-82e5-65276f8ddb56', 'a44e2488-55dd-4a2a-a809-64afbe6a0517', 'ee3c728d-493a-4828-86ae-9865f13a3504'];
const tag = (letter: string) => '"' + letter.repeat(64) + '"';
/** 시험마다 다른 작업 공간을 써서 앞 시험의 목록과 섞이지 않게 한다. */
let workspace = '';
let turn = 0;

function row(i: number, status: RequestJson['status'], letter = 'a', deck: string | null = 'talk'): RequestRow {
	const file = requestPath(deck, ids[i]);
	if (!file) throw new Error('잘못된 파일 이름');
	const body = { id: ids[i], at: `2026-12-2${i + 1}T00:00:00Z`, target: deck ? { segment: 'cover' } : { item: 'deck-paper' }, text: '고쳐 주세요.' };
	const request: RequestJson = status === 'done' ? { ...body, status, reply: '고쳤습니다.' } : { ...body, status };
	return { workspace, file, deck, id: ids[i], etag: tag(letter), raw: formatRequest(request), request, issues: [] };
}
const answer = (rows: RequestRow[]) => Response.json({
	workspace, writable: true, held: false, requests: rows
});

beforeEach(() => {
	workspace = 'paper-' + ++turn;
	localStorage.clear();
	vi.useFakeTimers();
});
afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it('이 기능을 처음 만난 브라우저에서는 그때까지의 답을 본 것으로 치고, 그 뒤에 온 답만 새것이다', () => {
	listed(workspace, [row(0, 'done'), row(1, 'open')]);
	expect(unseen([row(0, 'done'), row(1, 'open')])).toEqual([]);
	const rows = [row(0, 'done'), row(1, 'done', 'b')];
	listed(workspace, rows);
	expect(unseen(rows)).toEqual([rows[1]]);
	see(rows[1]);
	expect(unseen(rows)).toEqual([]);
});

it('다시 연 요청에 새 답이 오면 다시 새것이고, 거둔 요청의 기록은 남지 않는다', () => {
	listed(workspace, []);
	listed(workspace, [row(0, 'done'), row(1, 'done')]);
	see(row(0, 'done'));
	see(row(1, 'done'));
	listed(workspace, [row(0, 'done', 'c')]);
	expect(unseen([row(0, 'done', 'c')])).toHaveLength(1);
	see(row(0, 'done', 'c'));
	expect(JSON.parse(localStorage.getItem('ph-replies:' + workspace) ?? '')).toEqual({ [row(0, 'done').file]: 'c'.repeat(16) });
});

it('다른 탭에서 본 답은 이 탭에서도 새것이 아니다', () => {
	const stop = checkReplies(workspace, '/');
	const rows = [row(0, 'done')];
	listed(workspace, []);
	listed(workspace, rows);
	expect(unseen(rows)).toHaveLength(1);
	const key = 'ph-replies:' + workspace;
	const newValue = JSON.stringify({ [rows[0].file]: 'a'.repeat(16) });
	localStorage.setItem(key, newValue);
	window.dispatchEvent(new StorageEvent('storage', { key, newValue }));
	expect(unseen(rows)).toEqual([]);
	stop();
});

it('저장소를 막은 브라우저와 망가진 기록에서도 이 화면에서는 센다', () => {
	localStorage.setItem('ph-replies:' + workspace, '[오류');
	listed(workspace, []);
	const rows = [row(0, 'done')];
	listed(workspace, rows);
	expect(unseen(rows)).toHaveLength(1);
	const blocked = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('막힘'); });
	see(rows[0]);
	expect(unseen(rows)).toEqual([]);
	blocked.mockRestore();
});

it('요청 목록이 없는 화면에서는 한 번 읽고, 기다리는 요청이 있을 때만 이어서 읽는다', async () => {
	const replies = [[row(0, 'open')], [row(0, 'done', 'b')]];
	const request = vi.fn<(url: string) => Promise<Response>>(async () => answer(replies.shift() ?? []));
	vi.stubGlobal('fetch', request);
	const stop = checkReplies(workspace, '/');
	expect(request).not.toHaveBeenCalled();
	await vi.advanceTimersByTimeAsync(1_000);
	expect(request.mock.calls.map(([url]) => url)).toEqual([`/api/w/${workspace}/requests`]);
	expect(newReplies(workspace)).toBe(0);
	await vi.advanceTimersByTimeAsync(30_000);
	expect(request).toHaveBeenCalledTimes(2);
	expect(newReplies(workspace)).toBe(1);
	// 남은 요청이 없으면 올 답도 없다.
	await vi.advanceTimersByTimeAsync(300_000);
	expect(request).toHaveBeenCalledTimes(2);
	stop();
	document.dispatchEvent(new Event('visibilitychange'));
	await vi.advanceTimersByTimeAsync(30_000);
	expect(request).toHaveBeenCalledTimes(2);
});

it('화면이 이미 요청 목록을 듣고 있으면 따로 읽지 않고 그 목록으로 센다', async () => {
	const request = vi.fn(async () => answer([row(0, 'open')]));
	vi.stubGlobal('fetch', request);
	const lists = [[], [row(0, 'done', 'b')]];
	const source = Object.assign(new EventTarget(), { readyState: 1, close: vi.fn() });
	const client = createRequestClient({
		workspace, publish: () => {}, openEvents: () => source, request: async () => answer(lists.shift() ?? [])
	});
	const stop = checkReplies(workspace, '/');
	client.start();
	await vi.advanceTimersByTimeAsync(1_000);
	source.dispatchEvent(new MessageEvent('requests', { data: JSON.stringify({ deck: 'talk', id: ids[0] }) }));
	await vi.advanceTimersByTimeAsync(0);
	expect(newReplies(workspace)).toBe(1);
	expect(request).not.toHaveBeenCalled();
	client.dispose();
	document.dispatchEvent(new Event('visibilitychange'));
	await vi.advanceTimersByTimeAsync(0);
	expect(request).toHaveBeenCalledTimes(1);
	stop();
});

it('이 화면에서 쓴 답은 새 답으로 세지 않는다', async () => {
	const done = row(0, 'done', 'b');
	const lists = [[row(0, 'open')], [done]];
	const client = createRequestClient({
		workspace, publish: () => {}, openEvents: () => Object.assign(new EventTarget(), { readyState: 1, close: vi.fn() }),
		request: async (_, init) => init?.method === 'PUT'
			? Response.json(done.request, { headers: { etag: done.etag } }) : answer(lists.shift() ?? [])
	});
	await client.refresh();
	expect(await client.update(row(0, 'open'), { status: 'done', reply: '고쳤습니다.' })).toMatchObject({ ok: true });
	expect(unseen([done])).toEqual([]);
	expect(newReplies(workspace)).toBe(0);
	client.dispose();
});

it('목록은 미완료를 먼저 보이고, 새 답은 맨 위에 두며, 필터마다 검색에 맞는 수를 준다', () => {
	const rows = [row(0, 'done'), row(1, 'doing'), row(2, 'open', 'a', null), { ...row(0, 'done', 'b', null), place: { name: '새 논문' } }];
	const fresh = new Set([rows[3].file]);
	const shown = (search: string) => requestView(rows, search, fresh).groups.map(([key, group]) => [key === 'fresh' ? '새 답' : groupName(group[0]), group.length]);
	expect(shown('')).toEqual([['새 답', 1], ['덱 · talk', 1], ['참고', 1]]);
	expect(shown('?status=active')).toEqual(shown(''));
	expect(shown('?status=all')).toEqual([['새 답', 1], ['덱 · talk', 2], ['참고', 1]]);
	expect(shown('?status=open')).toEqual([['참고', 1]]);
	expect(shown('?q=새 논문')).toEqual([['새 답', 1]]);
	expect(requestView(rows, '', fresh).counts).toEqual({ active: 2, open: 1, doing: 1, done: 2, all: 4 });
	expect(requestView(rows, '?status=done&q=새 논문', fresh).counts).toEqual({ active: 0, open: 0, doing: 0, done: 1, all: 1 });
	// 주소로 바로 연 요청은 끝난 것이어도 보인다. 필터를 골랐으면 그 필터를 따른다.
	const link = listSearch('', rows[0]);
	expect(requestView(rows, link, fresh).selected).toBe(rows[0]);
	expect(requestView(rows, link + '&status=open', fresh).selected).toBeUndefined();
	expect(listSearch('', undefined, { status: 'all' })).toBe('?status=all');
	expect(listSearch('?status=all', undefined, { status: 'active' })).toBe('');
});
