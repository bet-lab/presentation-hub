/** 목록만으로 다음 항목의 판정을 열고 저장은 뒤에서 이어 보낸다. 앞 저장이 실패하거나 이웃이 먼저 고쳐도 판정을 잃거나 남의 것을 덮지 않는다. */
import { afterEach, assert, expect, it, vi } from 'vitest';
import type { LibraryItemJson } from './item.wire.ts';
import { librarySession } from './library.svelte.ts';

const api = '/api/library';
const readers = { group: () => null, statement: () => null, format: () => null };
const tag = (n: number) => '"' + n.toString(16).padStart(64, '0') + '"';
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const pathOf = (id: string) => api + '/items/' + id;

afterEach(() => { vi.unstubAllGlobals(); });

/** 항목마다 판을 따로 세고, 저장은 열쇠가 풀린 차례에 하나씩 판정하는 허브. */
async function open(options: { tags?: boolean } = {}) {
	const files = new Map(['site-a', 'site-b', 'site-c'].map((id, i): [string, { item: LibraryItemJson; version: number }] => [id, {
		version: i * 100 + 1,
		item: {
			v: 1, id, kind: 'site', title: id, tags: [], media: [],
			collected: { at: '2026-12-22T00:00:00Z', how: '직접 제작' }, rights: { note: '직접 제작' }
		}
	}]));
	const calls: string[] = [];
	const refusals: string[] = [];
	/** 저장마다 응답을 붙잡는다. 차례대로 하나씩 푼다. */
	const held: { id: string; go: () => void }[] = [];
	const file = (id: string) => {
		const found = files.get(id);
		assert.isDefined(found);
		return found;
	};
	const put = (id: string, patch: Pick<LibraryItemJson, 'marks' | 'favorite'>) => {
		const { item, version } = file(id);
		files.set(id, { item: { ...item, ...patch, marks: { ...item.marks, ...patch.marks } }, version: version + 1 });
	};
	vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
		init?.signal?.throwIfAborted();
		calls.push((init?.method ?? 'GET') + ' ' + url.slice(api.length));
		if (init?.method === 'PUT') {
			const id = url.slice(pathOf('').length);
			await new Promise<void>((resolve) => { held.push({ id, go: resolve }); });
			if (refusals.includes(id)) return Response.json({ message: '저장 오류' }, { status: 503 });
			if (new Headers(init.headers).get('if-match') !== tag(file(id).version)) return Response.json({ message: '내용이 바뀌었습니다.' }, { status: 412 });
			put(id, JSON.parse(String(init.body)));
			return new Response(null, { status: 204 });
		}
		if (url !== api) {
			const { item, version } = file(url.slice(pathOf('').length));
			return Response.json(item, { headers: { etag: tag(version) } });
		}
		return Response.json({
			items: [...files.values()].map(({ item }) => item), sets: [], statements: [], statementTags: [], writable: true, reasons: { v: 1, like: [], dislike: [] },
			...options.tags === false ? {} : { fileTags: [...files].map(([id, { version }]) => ({ path: 'items/' + id, tag: tag(version) })) }
		});
	});
	const session = librarySession(api, readers);
	await session.refresh();
	return {
		session, calls, held, refusals, put,
		stored: (id: string) => file(id).item.marks,
		/** 항목을 열어 판정을 저장까지 누른다. */
		judge(id: string, like: boolean) {
			session.open(id);
			const editor = session.items.get(id);
			assert.isDefined(editor);
			expect(editor.editable, id).toBe(true);
			editor.change({ marks: { like, reasons: [] } });
			return { editor, saving: editor.submit() };
		},
		puts: () => calls.filter((call) => call.startsWith('PUT')).map((call) => call.split('/')[2]),
		/** 붙잡은 저장 하나를 풀고 그 결과가 화면에 닿을 때까지 돌린다. */
		async release(id: string) {
			await vi.waitFor(() => { expect(held[0]?.id).toBe(id); });
			held.shift()?.go();
			await settle();
		}
	};
}

it('항목을 열어도 파일을 읽지 않고, 앞 저장이 끝나기 전에 고른 판정도 누른 차례대로 하나씩 저장한다', async () => {
	const hub = await open();
	const a = hub.judge('site-a', true);
	const b = hub.judge('site-b', false);
	const c = hub.judge('site-c', true);
	await settle();
	expect(hub.calls).toEqual(['GET ', 'PUT /items/site-a']);
	await hub.release('site-a');
	await a.saving;
	expect(hub.puts()).toEqual(['site-a', 'site-b']);
	await hub.release('site-b');
	await hub.release('site-c');
	await Promise.all([b.saving, c.saving]);
	expect(['site-a', 'site-b', 'site-c'].map(hub.stored)).toEqual([{ like: true, reasons: [] }, { like: false, reasons: [] }, { like: true, reasons: [] }]);
	for (const { editor } of [a, b, c]) expect(editor.draft).toBeNull();
	// 저장이 끝난 목록에서 다시 열면 저장한 값과 새 태그로 이어 고친다.
	await hub.session.reread();
	const again = hub.judge('site-a', false);
	await hub.release('site-a');
	await again.saving;
	expect(hub.stored('site-a')).toEqual({ like: false, reasons: [] });
});

it('앞 저장이 실패하면 그 판정은 초안으로 남고 뒤의 판정은 그대로 저장된다', async () => {
	const hub = await open();
	hub.refusals.push('site-a');
	const a = hub.judge('site-a', true);
	const b = hub.judge('site-b', true);
	await hub.release('site-a');
	await a.saving;
	expect(a.editor).toMatchObject({ failure: '저장 오류', saving: false, draft: { marks: { like: true, reasons: [] } } });
	await hub.release('site-b');
	await b.saving;
	expect(hub.stored('site-b')).toEqual({ like: true, reasons: [] });
	expect(hub.stored('site-a')).toBeUndefined();
	// 목록을 다시 읽어도 남은 초안은 지워지지 않고, 그 자리에서 다시 저장한다.
	await hub.session.reread();
	hub.refusals.length = 0;
	hub.session.open('site-a');
	expect(hub.session.items.get('site-a')).toBe(a.editor);
	const retry = a.editor.submit();
	await hub.release('site-a');
	await retry;
	expect(hub.stored('site-a')).toEqual({ like: true, reasons: [] });
});

it('차례를 기다리는 사이에 다른 창이 먼저 고친 항목은 덮지 않고, 내 판정과 새 값을 함께 남긴다', async () => {
	const hub = await open();
	const a = hub.judge('site-a', true);
	const b = hub.judge('site-b', true);
	const c = hub.judge('site-c', false);
	await settle();
	hub.put('site-b', { marks: { like: false, note: '다른 창의 메모' } });
	// 기다리는 저장이 있어도 목록 알림은 온다. 새 태그로 바꿔 보내면 남의 판정을 모르고 덮는다.
	await hub.session.refresh();
	await hub.release('site-a');
	await a.saving;
	await hub.release('site-b');
	await b.saving;
	expect(hub.stored('site-b')).toEqual({ like: false, note: '다른 창의 메모' });
	expect(b.editor.draft).toEqual({ marks: { like: true, reasons: [] } });
	expect(b.editor.remote?.value.marks).toEqual({ like: false, note: '다른 창의 메모' });
	await hub.release('site-c');
	await c.saving;
	expect(hub.stored('site-c')).toEqual({ like: false, reasons: [] });
	expect(hub.puts()).toEqual(['site-a', 'site-b', 'site-c']);
	// 새 값을 보고 승인해야만 다시 보낸다.
	const approved = b.editor.submit(b.editor.remote?.tag);
	await hub.release('site-b');
	await approved;
	expect(hub.stored('site-b')).toEqual({ like: true, reasons: [], note: '다른 창의 메모' });
});

it('화면을 떠나면 차례를 기다리던 저장을 보내지 않는다', async () => {
	const hub = await open();
	const a = hub.judge('site-a', true);
	const b = hub.judge('site-b', true);
	await settle();
	hub.session.stop();
	await hub.release('site-a');
	await Promise.all([a.saving, b.saving]);
	expect(hub.puts()).toEqual(['site-a']);
	expect(b.editor.draft).not.toBeNull();
});

it('목록에 태그가 없거나 목록을 읽지 못했으면 파일을 읽어 연다', async () => {
	const hub = await open({ tags: false });
	hub.session.open('site-a');
	const editor = hub.session.items.get('site-a');
	expect(editor?.editable).toBe(false);
	await vi.waitFor(() => { expect(editor?.editable).toBe(true); });
	expect(hub.calls).toEqual(['GET ', 'GET /items/site-a']);
});
