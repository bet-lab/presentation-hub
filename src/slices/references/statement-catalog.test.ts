/** 목록과 개별 조회가 섞여도 각 진술의 초안과 태그는 한 판을 가리켜야 한다. */
import { afterEach, assert, expect, it, vi } from 'vitest';
import { readCatalog, type Readers } from './browser.client.ts';
import { librarySession } from './library.svelte.ts';

const api = '/api/library';
const readers: Readers = {
	group: () => null, format: () => null,
	statement: (id, raw) => raw && typeof raw === 'object' && 'text' in raw && typeof raw.text === 'string'
		? { id, text: raw.text, basis: 'guess', state: 'open' } : null
};
const item = {
	v: 1, id: 'site-day', title: '낮', kind: 'site', tags: [], media: [],
	collected: { at: '2026-12-22T00:00:00Z', how: '직접 제작' }, rights: { note: '직접 제작' }
};
const tag = (n: number) => '"' + n.toString(16).padStart(64, '0') + '"';

function listing(count = 1, version = 1, items: unknown[] = []) {
	const statements = Array.from({ length: count }, (_, i) => ({ id: 's-' + i, text: '진술 ' + (version + i) }));
	return {
		items, sets: [], writable: true, reasons: { v: 1, like: [], dislike: [] }, statements,
		statementTags: statements.map(({ id }, i) => ({ id, tag: tag(version + i) })).reverse()
	};
}

function fixture() {
	const request = vi.fn<typeof fetch>();
	vi.stubGlobal('fetch', request);
	const session = librarySession(api, readers);
	const load = async (data = listing()) => {
		request.mockResolvedValueOnce(Response.json(data));
		await session.refresh();
	};
	return { request, session, load };
}

const broken = () => Response.json({ message: '현재 상태를 확인할 수 없습니다.' }, { status: 503 });

afterEach(() => { vi.unstubAllGlobals(); });

it('진술 42개를 목록 한 번에 받아 순서가 뒤집힌 태그도 id로 연결한다', async () => {
	const { request, session, load } = fixture();
	for (const version of [1, 2]) {
		await load(listing(42, version));
		expect(session.statements.size).toBe(42);
		for (let i = 0; i < 42; i++) {
			const editor = session.statements.get('s-' + i);
			expect(editor?.base).toMatchObject({ value: { text: '진술 ' + (version + i) }, tag: tag(version + i) });
			expect(editor?.editable).toBe(true);
		}
	}
	expect(request.mock.calls.map(([url]) => url)).toEqual([api, api]);
});

it('누락·중복·잘못된 태그가 있으면 목록 전체를 거절하고 이전 판으로도 쓰지 않는다', async () => {
	const data = listing(2);
	const [a, b] = data.statementTags;
	for (const statementTags of [undefined, [a], [a, a], [a, b, a], [a, { ...b, id: 'other' }], [a, { ...b, tag: 'W/' + b.tag }]]) {
		expect(readCatalog({ ...data, statementTags }, readers)).toBeNull();
	}
	const { session, load } = fixture();
	await load();
	const editor = session.statements.get('s-0');
	assert.isDefined(editor);
	await load({ ...data, statementTags: [] });
	expect(session.error).toBeTruthy();
	expect(editor.editable).toBe(false);
	await load({ ...data, writable: false });
	expect(session.error).toBe('');
	expect(editor.editable).toBe(false);
});

it('늦은 목록은 더 최근 목록의 권한이나 그 뒤 시작한 개별 조회의 태그를 되돌리지 않는다', async () => {
	const { session, request, load } = fixture();
	await load();
	const old = Promise.withResolvers<Response>();
	request.mockReturnValueOnce(old.promise);
	const first = session.refresh();
	await load({ ...listing(1, 2), writable: false });
	old.resolve(Response.json(listing()));
	await first;
	const editor = session.statements.get('s-0');
	assert.isDefined(editor);
	expect(editor.editable).toBe(false);
	expect(editor.base?.tag).toBe(tag(2));
	const pending = Promise.withResolvers<Response>();
	request.mockReturnValueOnce(pending.promise);
	const second = session.refresh();
	request.mockResolvedValueOnce(Response.json(listing(1, 3).statements[0], { headers: { etag: tag(3) } }));
	await editor.refresh();
	pending.resolve(Response.json(listing(1, 2)));
	await second;
	expect(editor.editable).toBe(true);
	expect(editor.base?.tag).toBe(tag(3));

	const delayed = Promise.withResolvers<Response>();
	request.mockReturnValueOnce(delayed.promise);
	const file = editor.refresh();
	await load(listing(1, 4));
	delayed.resolve(Response.json(listing(1, 3).statements[0], { headers: { etag: tag(3) } }));
	await file;
	expect(editor.base?.tag).toBe(tag(4));
});

it('412 뒤 개별 재조회가 끝나기 전에는 목록으로 잠금을 풀지 않고 원문이 사라져도 초안을 보존한다', async () => {
	const { session, request, load } = fixture();
	await load();
	const editor = session.statements.get('s-0');
	assert.isDefined(editor);
	editor.change({ text: '내 수정' });
	const waiting = Promise.withResolvers<Response>();
	const started = Promise.withResolvers<void>();
	request.mockResolvedValueOnce(Response.json({ message: '다른 판' }, { status: 412 }))
		.mockImplementationOnce(() => { started.resolve(); return waiting.promise; });
	const saving = editor.submit();
	await started.promise;
	expect(request.mock.calls[1][1]).toMatchObject({ method: 'PUT', headers: { 'If-Match': tag(1) } });
	expect(request.mock.calls[2][0]).toBe(api + '/statements/s-0');
	await load(listing(1, 2));
	expect(editor.saving).toBe(true);
	expect(editor.remote).toBeNull();
	request.mockResolvedValueOnce(Response.json(listing(1, 3)));
	waiting.resolve(Response.json(listing(1, 3).statements[0], { headers: { etag: tag(3) } }));
	await saving;
	expect(editor.saving).toBe(false);
	expect(editor.remote?.tag).toBe(tag(3));
	await load(listing(1, 4));
	expect(editor.remote?.tag).toBe(tag(4));
	expect(editor.base?.tag).toBe(tag(1));
	await editor.submit(tag(3));
	await load(listing(0));
	expect(session.statements.get('s-0')).toBe(editor);
	expect(editor.draft).toEqual({ text: '내 수정' });
	expect(request.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
});

it('다시 읽기는 파일만 읽고, 목록까지 읽지 못해 잠겼으면 목록부터 읽어 초안을 그대로 둔 채 푼다', async () => {
	const { session, request, load } = fixture();
	const url = api + '/items/site-day';
	const list = listing(0, 1, [item]);
	const down = new Set<unknown>();
	await load(list);
	request.mockImplementation(async (at) => down.has(at) ? broken()
		: at === api ? Response.json(list) : Response.json(item, { headers: { etag: tag(1) } }));
	session.open(item.id);
	const editor = session.items.get(item.id);
	assert.isDefined(editor);
	await vi.waitFor(() => expect(editor.editable).toBe(true));
	editor.change({ marks: { note: '쓰던 메모' } });

	for (const { lost, read } of [{ lost: [url], read: [url] }, { lost: [api, url], read: [api, url] }]) {
		for (const at of lost) down.add(at);
		await session.refresh();
		await editor.refresh();
		expect(editor.readError).toBe('현재 상태를 확인할 수 없습니다.');
		expect(editor.editable).toBe(!lost.includes(api));

		down.clear();
		request.mockClear();
		await editor.reload();
		await vi.waitFor(() => {
			expect(editor.editable).toBe(true);
			expect(editor.readError).toBe('');
		});
		expect(request.mock.calls.map(([at]) => at)).toEqual(read);
		expect(editor.draft).toEqual({ marks: { note: '쓰던 메모' } });
	}
});

it('목록은 아직 읽지 못해도 파일이 돌아왔으면 다시 읽기로 저장을 확인하고, 목록까지 돌아오면 잠금도 푼다', async () => {
	const { session, request, load } = fixture();
	await load();
	const editor = session.statements.get('s-0');
	assert.isDefined(editor);
	editor.change({ text: '저장한 글' });
	request.mockResolvedValueOnce(new Response(null, { status: 204 })).mockImplementation(async () => broken());
	await editor.submit();
	await vi.waitFor(() => expect(session.error).toBe('참고 목록을 불러오지 못했습니다.'));
	expect(session.detail).toBe('현재 상태를 확인할 수 없습니다.');
	expect(editor.readError).toBe('현재 상태를 확인할 수 없습니다.');
	expect(editor.saved).toBe(false);

	let list = broken;
	request.mockImplementation(async (url) =>
		url === api ? list() : Response.json({ text: '저장한 글' }, { headers: { etag: tag(2) } }));
	for (const back of [false, true]) {
		if (back) list = () => Response.json({ ...listing(1, 2), statements: [{ id: 's-0', text: '저장한 글' }] });
		await editor.reload();
		await vi.waitFor(() => expect(editor.editable).toBe(back));
		expect(editor.readError).toBe('');
		expect(editor.saved).toBe(true);
		expect(editor.draft).toBeNull();
	}
	expect(request.mock.calls.filter(([, init]) => init?.method === 'PUT')).toHaveLength(1);
});
