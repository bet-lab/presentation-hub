import { describe, expect, it, vi } from 'vitest';
import { applyEdit, type EditJson } from './edit.client.ts';
import type { EditorPart, EditorView } from './editor.client.ts';
import { formatDeck, type DeckJson } from './format.wire.ts';
import {
	afterSelection, destination, drop, duplicateSelection, entrance, insertScene, matchesSearch, readPictures, segmentRows
} from './segment-list.client.ts';

const generation = 'a'.repeat(16);
const input = 'b'.repeat(64);
const tag = '"' + 'c'.repeat(64) + '"';
const base: DeckJson = {
	v: 1, id: 'demo', title: '새로운 규칙', canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [
		{ id: 'first', scene: 'text', sceneVersion: 1, seed: 3, props: { title: '처음' }, part: 'old', beats: [{ at: 0.6 }] },
		{ id: 'next', scene: 'gone', sceneVersion: 1, seed: 4, props: { boxes: [{ text: '끝' }] }, beats: [], enter: { kind: 'continue' } }
	]
};

function setup(deck = structuredClone(base)) {
	const view: EditorView = {
		deck, segment: deck.segments[0] ?? null, target: deck.segments.length ? { segment: 'first', beat: 0 } : null,
		warnings: [], preview: null, writable: true, savedTag: tag, revision: 1, library: 0,
		generation: { id: generation, player: '', scenes: {}, themes: {}, sceneMetas: { scenes: [{
			id: 'text', name: '제목', kind: 'slide', version: 1, fields: { title: { kind: 'text', label: '제목', description: null } },
			anchors: [], beats: [0.5], beatDur: 500, continuable: false, variantOf: null
		}] } },
		previews: { text: { title: '다음 제목' } }
	};
	const commit = vi.fn((op: EditJson) => {
		const result = applyEdit(view.deck, op, view.generation.sceneMetas);
		if (!result.ok) throw new Error(JSON.stringify(result.errors));
		view.deck = result.deck;
		view.revision++;
		return true;
	});
	const part: EditorPart = { view, actions: {
		commit, select: vi.fn(), current: () => view, cancel: vi.fn(), notify: vi.fn(), preview: () => false,
		freshId: () => 'new', media: async () => ({ ok: false, message: '매체 없음' }),
		draft: () => () => undefined, lost: vi.fn(), saved: async () => true
	} };
	return { ...part, commit };
}

describe('목록과 편집기의 경계', () => {
	it('검색과 장면 누락에도 덱의 원래 정지 자리 번호·제목이 남는다', () => {
		const { view } = setup();
		const { rows, count } = segmentRows(view);
		expect(count).toBe(3);
		expect(rows.filter((row) => matchesSearch(' 끝 '.normalize('NFD'), row.title)))
			.toMatchObject([{ id: 'next', index: 1, title: '끝', scene: 'gone', missing: true, first: 2 }]);
		expect(matchesSearch(' GONE ', 'gone')).toBe(true);
	});

	it('빈 덱과 선택 뒤에 실제 미리보기 내용과 기본 멈춤점으로 넣고 한 번 확정한다', () => {
		for (const part of [setup({ ...base, segments: [] }), setup()]) {
			const index = part.view.deck.segments.length ? 1 : 0;
			expect(afterSelection(part.view)).toBe(index);
			expect(insertScene(part, 'gone', index)).toBe(false);
			expect(insertScene(part, 'text', index)).toBe(true);
			expect(part.commit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: 'insert', index }), { segment: 'new', beat: 0 }, true);
			expect(part.view.deck.segments[index]).toMatchObject({ props: { title: '다음 제목' }, beats: [{ at: 0.5 }] });
		}
	});

	it('복제는 원래 묶음에서 한 구간만 떼고 선택을 새 구간에 둔다', () => {
		const part = setup();
		expect(duplicateSelection(part)).toBe(true);
		expect(part.commit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: 'duplicate', ids: ['new'] }), { segment: 'new', beat: 0 }, true);
		expect(part.view.deck.segments[1]).not.toHaveProperty('part');
		expect(part.view.deck.segments[0]?.part).toBe('old');
	});

	it('끄는 동안 판·권한이 바뀌었거나 놓은 곳이 그대로면 쓰지 않는다', () => {
		const part = setup();
		const moving = { id: 'first', kind: 'move', revision: 1 } as const;
		part.view.writable = false;
		expect(drop(part, moving, 1)).toBe(false);
		expect(insertScene(part, 'text', 1)).toBe(false);
		expect(duplicateSelection(part)).toBe(false);
		part.view.writable = true;
		for (const index of [-1, 0, 2, NaN]) expect(drop(part, moving, index)).toBe(false);
		expect(drop(part, { ...moving, id: 'gone' }, 1)).toBe(false);
		expect(part.commit).not.toHaveBeenCalled();
		expect(drop(part, moving, 1)).toBe(true);
		expect(drop(part, moving, 0)).toBe(false);
		expect(part.commit).toHaveBeenCalledExactlyOnceWith({ kind: 'move', id: 'first', index: 1 }, { segment: 'first', beat: 0 }, true);
	});

	it('실제 목록 영역을 벗어난 놓기는 취소하고 장면 삽입은 같은 행의 위·아래를 구별한다', () => {
		const list = document.createElement('div');
		const row = document.createElement('li');
		list.append(row);
		row.dataset.segmentIndex = '1';
		list.getBoundingClientRect = () => new DOMRect(20, 10, 200, 160);
		row.getBoundingClientRect = () => new DOMRect(20, 30, 200, 90);
		const lift = { kind: 'insert', id: 'text', revision: 1 } as const;
		expect(destination(lift, list, { x: 10, y: 60 })).toBeNull();
		expect(destination(lift, list, { x: 30, y: 60 })).toBe(1);
		expect(destination(lift, list, { x: 30, y: 90 })).toBe(2);
		expect(destination({ ...lift, kind: 'move' }, list, { x: 30, y: 90 })).toBe(1);
		const part = setup();
		expect(drop(part, lift, 2)).toBe(true);
		expect(part.view.deck.segments[2]?.scene).toBe('text');
	});

	it('지금 세대의 전환 경고만 표시한다', () => {
		const { view } = setup();
		const row = view.deck.segments[1];
		if (!row) throw new Error('이어 가기 구간이 없다');
		view.preview = { pending: false, error: null, result: {
			type: 'preview-drawn', generation, document: 'a'.repeat(32), seq: 3, load: 1,
			layout: { s: 1, ox: 0, oy: 0, width: 1280, height: 720, dpr: 1, batch: 1 },
			segment: 'next', at: 2, progress: 0, time: 0, transition: null, warnings: [{ segment: 'next', message: '원본 없음' }]
		} };
		expect(entrance(view, row)).toEqual({ visible: true, title: '이어 가기 · 교차로 재생', warning: '원본 없음' });
		view.generation.id = 'd'.repeat(16);
		expect(entrance(view, row).warning).toBe('');
	});
});

describe('저장 판과 정지 자리의 결합', () => {
	const reply = (file: DeckJson, etag = tag, stops = 3, id = generation) => vi.fn<typeof fetch>(async (url) =>
		String(url).includes('/stops?') ? Response.json({ generation: id, input, stops })
			: new Response(formatDeck(file), { headers: { etag } }));
	it('작업 공간·세대·촬영 입력으로 요청을 고정한다', async () => {
		const { view } = setup();
		view.workspace = 'new-deck';
		const request = reply(view.deck);
		const pictures = await readPictures(view, 3, new AbortController().signal, request);
		if (pictures.state !== 'ready') throw new Error(pictures.state);
		expect(request.mock.calls.map(([url]) => url)).toEqual([
			'/w/new-deck/decks/demo/stops?generation=' + generation, '/api/w/new-deck/decks/demo'
		]);
		expect(pictures.url(2)).toBe('/w/new-deck/decks/demo/thumbnails/2?generation=' + generation + '&comparison=' + input);
	});

	it('저장 중, 취소, 정지 자리 수·세대·태그·본문 불일치와 연결 실패 때 지난 그림을 내지 않는다', async () => {
		const { view } = setup();
		const controller = new AbortController();
		const request = reply(view.deck);
		expect(await readPictures({ ...view, savedTag: null }, 3, controller.signal, request)).toEqual({ state: 'saving' });
		expect(request).not.toHaveBeenCalled();
		for (const read of [
			reply(base, tag, 2), reply(base, tag, 3, 'e'.repeat(16)),
			reply({ ...base, title: '같은 주소의 다른 덱' }), vi.fn<typeof fetch>().mockRejectedValue(new Error('연결 끊김'))
		]) expect(await readPictures(view, 3, controller.signal, read)).toEqual({ state: 'failed' });
		// 밖에서 덱이나 장면이 바뀐 것은 따로 알린다
		for (const read of [
			reply(base, 'different'), reply(base, 'different', 2),
			vi.fn<typeof fetch>(async () => new Response('', { status: 409 })), vi.fn<typeof fetch>(async () => new Response('', { status: 404 }))
		]) {
			expect(await readPictures(view, 3, controller.signal, read)).toEqual({ state: 'failed', stale: true });
		}
		controller.abort();
		expect(await readPictures(view, 3, controller.signal, request)).toEqual({ state: 'failed' });
		expect(request).toHaveBeenCalledTimes(1);
	});
});
