import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyEdit, edit, redo, startHistory, undo, type EditHistory, type EditJson } from './edit.client.ts';
import type { EditorView } from './editor.client.ts';
import { formatDeck, type DeckJson, type SegmentJson } from './format.wire.ts';
import { createDeckRatio, fitState, ratioName } from './deck-ratio.client.ts';
import type { edgeSegments } from './picture-edge.client.ts';

const wide = { w: 1280, h: 720 } as const;
const tall = { w: 1280, h: 800 } as const;
const scenes: EditorView['generation']['sceneMetas'] = { scenes: [{
	id: 'text', name: '제목', kind: 'slide', version: 1, fields: { title: { kind: 'text', label: '제목', description: null } },
	anchors: [], beats: [], beatDur: 500, continuable: false, variantOf: null
}] };
const row = (id: string, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'text', sceneVersion: 1, seed: 1, props: { title: '글' }, beats: [], ...more });
const UNREAD = '그림을 다 확인하지 못해 모두 만든 모양 그대로 두었습니다. 아래에서 슬라이드마다 고칠 수 있습니다.';
const CHANGED = '찾는 동안 덱이 바뀌었습니다. 다시 누르세요.';

type Find = typeof edgeSegments;
type Found = Awaited<ReturnType<Find>>;

function open({ canvas = wide, segments = [row('a'), row('b'), row('c')], regions = 0, saves = true, find: answer }: {
	canvas?: DeckJson['canvas']; segments?: SegmentJson[]; regions?: number; saves?: boolean; find?: Find;
} = {}) {
	const deck: DeckJson = { v: 1, id: 'demo', title: '덱', canvas, theme: 'default', segments };
	let history: EditHistory = startHistory(deck);
	const { promise, resolve } = Promise.withResolvers<Found>();
	const find = vi.fn<Find>(answer ?? (async (_, { signal }) => Promise.race([promise, new Promise<Found>((stop) => {
		signal.addEventListener('abort', () => { stop({ complete: false, changed: false, ids: [] }); });
	})])));
	const step = (result: ReturnType<typeof edit>) => {
		if (!result.ok) throw new Error(JSON.stringify(result.errors));
		({ history } = result);
		ratio.check();
		return true;
	};
	const view = (): EditorView => ({
		deck: history.deck, segment: null, chosen: [], target: null, warnings: [], preview: null, writable: true, peek: null, readOnly: false, savedTag: '"a"', revision: 1, acts: 1, library: 0,
		previews: {}, generation: { id: 'a'.repeat(16), player: '', scenes: {}, themes: {}, sceneMetas: scenes }
	});
	const commit = vi.fn((op: EditJson) => {
		const next = applyEdit(history.deck, op, scenes);
		if (next.ok && formatDeck(next.deck) === formatDeck(history.deck)) return false;
		return step(edit(history, op, scenes));
	});
	const publish = vi.fn();
	const tell = vi.fn();
	const saved = vi.fn(async () => saves);
	const ratio = createDeckRatio({ current: view, commit, saved, regions: () => regions, publish, tell, find });
	return {
		ratio, commit, publish, tell, find, saved, found: (ids: string[], complete = true, changed = false) => { resolve({ complete, changed, ids }); },
		get deck() { return history.deck; }, original: formatDeck(deck),
		edit: (op: EditJson) => step(edit(history, op, scenes)),
		undo: () => step(undo(history, scenes)), redo: () => step(redo(history, scenes))
	};
}
const fits = (deck: DeckJson) => deck.segments.map(({ canvas }) => canvas && (canvas.fit ?? 'keep'));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
	expect(vi.getTimerCount()).toBe(0);
	vi.useRealTimers();
});

describe('덱의 비율', () => {
	it('16:10으로 바꾸면 저장을 끝낸 뒤 끝까지 찬 구간을 찾아 연산 한 번으로 바꾸고, 되돌리면 처음 파일이다', async () => {
		const t = open();
		t.ratio.change('16:10');
		expect(t.publish).toHaveBeenLastCalledWith({ done: 0, total: 0 });
		await vi.waitFor(() => { expect(t.find).toHaveBeenCalledOnce(); });
		const [, options] = t.find.mock.calls[0];
		expect(options.ids).toEqual(['a', 'b', 'c']);
		options.progress(2, 3);
		expect(t.publish).toHaveBeenLastCalledWith({ done: 2, total: 3 });
		expect(t.commit).not.toHaveBeenCalled();
		t.found(['b']);
		await vi.waitFor(() => { expect(t.commit).toHaveBeenCalledExactlyOnceWith({ kind: 'setCanvas', canvas: tall, redraw: ['b'] }); });
		expect(t.publish).toHaveBeenLastCalledWith(null);
		expect(fits(t.deck)).toEqual(['keep', 'redraw', 'keep']);
		expect(t.tell).not.toHaveBeenCalled();
		t.undo();
		expect(formatDeck(t.deck)).toBe(t.original);
	});

	it('16:9로 바꿀 때는 찾지 않고 모두 모양을 그대로 둔다. 같은 비율은 아무 일도 하지 않는다', () => {
		const t = open({ canvas: tall });
		t.ratio.change('16:10');
		expect(t.commit).not.toHaveBeenCalled();
		t.ratio.change('16:9');
		expect(t.commit).toHaveBeenCalledExactlyOnceWith({ kind: 'setCanvas', canvas: wide, redraw: [] });
		expect(t.find).not.toHaveBeenCalled();
		expect(fits(t.deck)).toEqual(['keep', 'keep', 'keep']);
	});

	it('처음 비율로 돌아가면 만든 비율이 지금 덱과 같은 구간만 찾고, 볼 것이 없으면 바로 바꾼다', async () => {
		const some = open({ segments: [row('a', { canvas: tall }), row('b')] });
		some.ratio.change('16:10');
		await vi.waitFor(() => { expect(some.find).toHaveBeenCalledOnce(); });
		expect(some.find.mock.calls[0][1].ids).toEqual(['b']);
		some.found([]);
		await vi.waitFor(() => { expect(some.commit).toHaveBeenCalledOnce(); });
		const none = open({ segments: [row('a', { canvas: tall })] });
		none.ratio.change('16:10');
		expect(none.find).not.toHaveBeenCalled();
		expect(formatDeck(none.deck)).not.toContain('"fit"');
		expect(none.deck.segments[0]).not.toHaveProperty('canvas');
	});

	it('영역을 가리키는 열린 요청이 있으면 비율을 바꾼 뒤에만 알린다', async () => {
		const t = open({ canvas: tall, regions: 2 });
		t.ratio.change('16:9');
		expect(t.tell).toHaveBeenCalledExactlyOnceWith('열린 요청 2건이 가리키는 위치가 어긋날 수 있습니다.');
		t.ratio.fit('redraw');
		expect(t.commit).toHaveBeenCalledTimes(2);
		expect(t.tell).toHaveBeenCalledOnce();
	});
});

describe('찾는 중', () => {
	it('취소하면 요청과 타이머를 거두고 아무것도 바꾸지 않는다. 늦게 온 답도 쓰지 않는다', async () => {
		const t = open();
		t.ratio.change('16:10');
		await vi.waitFor(() => { expect(t.find).toHaveBeenCalledOnce(); });
		t.ratio.cancel();
		expect(t.find.mock.calls[0][1].signal.aborted).toBe(true);
		expect(t.publish).toHaveBeenLastCalledWith(null);
		t.found(['b']);
		await vi.advanceTimersByTimeAsync(100_000);
		expect(t.commit).not.toHaveBeenCalled();
		expect(t.tell).not.toHaveBeenCalled();
	});

	it('찾는 동안 다시 눌러도 하나만 찾는다', async () => {
		const t = open();
		t.ratio.change('16:10');
		t.ratio.change('16:10');
		t.ratio.fit('keep');
		await vi.waitFor(() => { expect(t.find).toHaveBeenCalledOnce(); });
		t.found([]);
		await vi.waitFor(() => { expect(t.commit).toHaveBeenCalledOnce(); });
		expect(t.saved).toHaveBeenCalledOnce();
	});

	it.each([
		['90초 동안 새 그림이 오지 않으면', {}, async () => { await vi.advanceTimersByTimeAsync(90_000); }],
		['저장하지 못했으면', { saves: false }, async () => { await vi.advanceTimersByTimeAsync(0); }],
		['그림 하나를 읽지 못했으면', { find: async () => ({ complete: false, changed: false, ids: ['b'] }) }, async () => { await vi.advanceTimersByTimeAsync(0); }]
	] satisfies [string, Parameters<typeof open>[0], () => Promise<void>][])('%s 모두 모양 그대로 바꾸고 알린다', async (_, options, wait) => {
		const t = open(options);
		t.ratio.change('16:10');
		await wait();
		expect(t.commit).toHaveBeenCalledExactlyOnceWith({ kind: 'setCanvas', canvas: tall, redraw: [] });
		expect(fits(t.deck)).toEqual(['keep', 'keep', 'keep']);
		expect(t.tell).toHaveBeenCalledExactlyOnceWith(UNREAD);
	});

	it('저장이 90초를 넘겨도 기다렸다가 찾고, 그림은 그때부터 90초를 센다', async () => {
		const t = open();
		const { promise, resolve } = Promise.withResolvers<boolean>();
		t.saved.mockReturnValueOnce(promise);
		t.ratio.change('16:10');
		await vi.advanceTimersByTimeAsync(200_000);
		expect(t.commit).not.toHaveBeenCalled();
		resolve(true);
		await vi.advanceTimersByTimeAsync(89_000);
		expect(t.find).toHaveBeenCalledOnce();
		expect(t.commit).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1000);
		expect(t.tell).toHaveBeenCalledExactlyOnceWith(UNREAD);
	});

	it('그림이 이어서 오면 90초를 넘겨도 끝까지 찾고, 끊기면 그때부터 90초를 센다', async () => {
		const [slow, stuck] = [open(), open()];
		for (const t of [slow, stuck]) t.ratio.change('16:10');
		for (const done of [0, 1, 2]) {
			await vi.advanceTimersByTimeAsync(80_000);
			for (const t of [slow, stuck]) t.find.mock.calls[0][1].progress(done, 3);
		}
		slow.found(['b']);
		await vi.advanceTimersByTimeAsync(89_000);
		expect(slow.commit).toHaveBeenCalledExactlyOnceWith({ kind: 'setCanvas', canvas: tall, redraw: ['b'] });
		expect(slow.tell).not.toHaveBeenCalled();
		expect(stuck.commit).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1000);
		expect(stuck.commit).toHaveBeenCalledExactlyOnceWith({ kind: 'setCanvas', canvas: tall, redraw: [] });
		expect(stuck.tell).toHaveBeenCalledExactlyOnceWith(UNREAD);
	});

	it.each([
		['편집하면', (t: ReturnType<typeof open>) => { t.edit({ kind: 'setNotes', id: 'a', notes: '새 노트' }); }],
		['편집하고 되돌리면', (t: ReturnType<typeof open>) => {
			t.edit({ kind: 'setNotes', id: 'a', notes: '새 노트' });
			t.undo();
		}]
	])('사이에 %s 바로 그만두고 비율을 바꾸지 않는다', async (_, change) => {
		const t = open();
		t.ratio.change('16:10');
		await vi.waitFor(() => { expect(t.find).toHaveBeenCalledOnce(); });
		change(t);
		expect(t.find.mock.calls[0][1].signal.aborted).toBe(true);
		expect(t.publish).toHaveBeenLastCalledWith(null);
		t.found(['b']);
		await vi.advanceTimersByTimeAsync(0);
		expect(t.commit).not.toHaveBeenCalled();
		expect(t.deck.canvas).toEqual(wide);
		expect(t.tell).toHaveBeenCalledExactlyOnceWith(CHANGED);
	});

	it.each([
		['비율을 바꾸지 않는다', { canvas: wide }, (t: ReturnType<typeof open>) => { t.ratio.change('16:10'); }],
		['구간마다 맞춤도 바꾸지 않는다', { canvas: tall, segments: [row('a', { canvas: wide })] }, (t: ReturnType<typeof open>) => { t.ratio.fit('each'); }]
	])('읽는 동안 바깥에서 덱이 바뀌었으면 %s', async (_, options, act) => {
		const t = open(options);
		act(t);
		await vi.waitFor(() => { expect(t.find).toHaveBeenCalledOnce(); });
		t.found([], false, true);
		await vi.advanceTimersByTimeAsync(0);
		expect(t.commit).not.toHaveBeenCalled();
		expect(formatDeck(t.deck)).toBe(t.original);
		expect(t.publish).toHaveBeenLastCalledWith(null);
		expect(t.tell).toHaveBeenCalledExactlyOnceWith(CHANGED);
	});

	it('찾는 사이의 되돌리기도 덱을 바꾼 것으로 본다', async () => {
		const t = open();
		t.edit({ kind: 'setNotes', id: 'a', notes: '앞의 노트' });
		t.ratio.change('16:10');
		await vi.waitFor(() => { expect(t.find).toHaveBeenCalledOnce(); });
		t.undo();
		await vi.advanceTimersByTimeAsync(0);
		expect(formatDeck(t.deck)).toBe(t.original);
		expect(t.commit).not.toHaveBeenCalled();
		expect(t.tell).toHaveBeenCalledExactlyOnceWith(CHANGED);
	});
});

describe('구간마다 맞춤', () => {
	const keep = { canvas: wide };
	const redraw = { canvas: { ...wide, fit: 'redraw' as const } };

	it('섞여 있으면 구간마다, 모두 같으면 그 맞춤으로 보이고 수를 센다', () => {
		const state = (...segments: SegmentJson[]) => fitState(open({ canvas: tall, segments }).deck);
		expect(state(row('a'), row('b', { canvas: tall }))).toBeNull();
		expect(state(row('a', keep), row('b', redraw), row('c'), row('d', keep))).toEqual({ way: 'each', ratio: '16:9', count: 3, redraw: 1 });
		expect(state(row('a', keep), row('b'))).toEqual({ way: 'keep', ratio: '16:9', count: 1, redraw: 0 });
		expect(state(row('a', redraw))).toEqual({ way: 'redraw', ratio: '16:9', count: 1, redraw: 1 });
		expect(ratioName(tall)).toBe('16:10');
	});

	it('모양 그대로와 다시 그리기는 만든 비율이 다른 구간을 연산 한 번으로 바꾼다', () => {
		const t = open({ canvas: tall, segments: [row('a', keep), row('b'), row('c', redraw)] });
		t.ratio.fit('redraw');
		expect(t.commit).toHaveBeenLastCalledWith({ kind: 'setFit', keep: [], redraw: ['a', 'c'] });
		t.ratio.fit('keep');
		expect(t.commit).toHaveBeenLastCalledWith({ kind: 'setFit', keep: ['a', 'c'], redraw: [] });
		expect(t.find).not.toHaveBeenCalled();
	});

	it.each(['비율', '맞춤'])('%s을 바꿀 때 이어진 장은 제외한 장까지 같이 그리며 안내에서 뺀다', async (way) => {
		const change = way === '비율';
		const canvas = change ? {} : keep;
		const t = open({ canvas: change ? wide : tall, segments: [
			row('a', { ...canvas, part: 'one', skip: true }), row('b', { ...canvas, part: 'one' }), row('c', canvas)
		] });
		if (change) t.ratio.change('16:10');
		else t.ratio.fit('each');
		t.found(['b', 'c']);
		await vi.advanceTimersByTimeAsync(0);
		expect(fits(t.deck)).toEqual(['redraw', 'redraw', 'redraw']);
		expect(t.tell).not.toHaveBeenCalled();
	});

	it('구간마다 맞춤은 다시 찾고, 이어진 구간은 하나라도 끝에 닿으면 함께 다시 그린다', async () => {
		const t = open({ canvas: tall, segments: [
			row('a', { ...keep, part: 'one' }), row('b', { ...keep, part: 'one', props: { title: '글' } }), row('c', redraw), row('d')
		] });
		t.ratio.fit('each');
		await vi.waitFor(() => { expect(t.find).toHaveBeenCalledOnce(); });
		expect(t.find.mock.calls[0][1].ids).toEqual(['a', 'b', 'c']);
		t.found(['b']);
		await vi.waitFor(() => { expect(t.commit).toHaveBeenCalledExactlyOnceWith({ kind: 'setFit', keep: ['c'], redraw: ['a', 'b'] }); });
		expect(fits(t.deck)).toEqual(['redraw', 'redraw', 'keep', undefined]);
	});

	it('찾아도 달라질 것이 없거나 다 읽지 못했으면 그대로 두고 까닭을 알린다', async () => {
		const same = open({ canvas: tall, segments: [row('a', keep)] });
		same.ratio.fit('each');
		same.found([]);
		await vi.advanceTimersByTimeAsync(0);
		expect(formatDeck(same.deck)).toBe(same.original);
		expect(same.tell).toHaveBeenCalledExactlyOnceWith('다시 찾아도 맞춤이 지금과 같습니다.');
		const unread = open({ canvas: tall, segments: [row('a', redraw)] });
		unread.ratio.fit('each');
		unread.found([], false);
		await vi.advanceTimersByTimeAsync(0);
		expect(unread.commit).not.toHaveBeenCalled();
		expect(unread.tell).toHaveBeenCalledExactlyOnceWith('그림을 다 확인하지 못해 맞춤을 바꾸지 않았습니다.');
	});
});

it('비율을 바꾸거나 슬라이드마다 맞출 때 그림을 확인하지 않는 장수를 알린다', async () => {
	const t = open({ segments: [row('a', { skip: true }), row('b')] });
	t.ratio.change('16:10');
	t.found(['b']);
	await vi.waitFor(() => expect(t.commit).toHaveBeenCalledOnce());
	expect(t.tell).toHaveBeenCalledWith(expect.stringContaining('제외한 슬라이드 1장'));
	t.ratio.fit('each');
	expect(t.tell).toHaveBeenCalledTimes(2);
	expect(t.find).toHaveBeenCalledOnce();
});
