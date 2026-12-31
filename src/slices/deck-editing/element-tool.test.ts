// 고른 요소의 상태가 어느 덱과 그림의 것인지 지키는지 본다. 무대 대신 시험이 답을 보낸다. 실제 무대와의 왕복은 tests/e2e/editor-element.spec.ts가 본다.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { applyEdit, type EditJson } from './edit.client.ts';
import type { EditorActions, EditorView } from './editor.client.ts';
import { createElementTool, startsWithList } from './element-tool.svelte.ts';
import type { ColumnsJson, ElementCommandJson, PickedJson } from './element-tool.wire.ts';
import type { AdjustJson, DeckJson, JsonObject } from './format.wire.ts';
import type { PreviewResultJson, PreviewTargetJson } from './preview.client.ts';
import type { SceneMetaJson } from './ports.ts';

const text = { kind: 'text', label: '글', description: null } as const;
const meta: SceneMetaJson = {
	id: 'steps', version: 1, name: '장면', kind: 'slide', beats: [], beatDur: 200, variantOf: null, continuable: false, anchors: [],
	fields: { title: text, points: { kind: 'list', description: null, item: text } }
};
const letters = { family: 'body', size: 28, weight: 400, align: 'left' } as const;
const picked = (over: Partial<PickedJson> = {}): PickedJson => ({
	place: { at: '/title' }, list: null, own: null, all: null, name: '제목', text: '제목', top: false, box: { x: 100, y: 100, w: 300, h: 40 }, unit: 1,
	shift: { x: [1, 0], y: [0, 1] }, lines: { x: [], y: [] }, letters: { now: letters, without: letters, scene: letters }, width: { now: 300, without: 300 },
	aligns: true, warn: [], ...over
});
const point = (over: Partial<PickedJson> = {}) => picked({ place: { at: '/points/1', text: '나' }, list: { at: '/points', shown: 2 }, name: '목록 항목', text: '나', ...over });
const columns: ColumnsJson = {
	place: { at: '1/2', tag: 'div', of: 1 }, own: null, box: { x: 80, y: 180, w: 1120, h: 400 }, split: 640, widths: [540, 540], base: [540, 540], pair: true, swapped: false
};

function open(adjust?: AdjustJson[]) {
	const frame = document.createElement('iframe');
	document.body.append(frame);
	const source = frame.contentWindow;
	if (!source) throw new Error('틀이 없다');
	const sent: ElementCommandJson[] = [];
	vi.spyOn(source, 'postMessage').mockImplementation((command: ElementCommandJson) => {
		// 무대는 값이 undefined인 칸이 든 자리를 거절한다
		expect(command).toStrictEqual(JSON.parse(JSON.stringify(command)));
		sent.push(command);
	});
	const segment = (id: string) => ({
		id, scene: 'steps', sceneVersion: 1, seed: 1, props: { title: '제목', points: ['가', '나', '다'] }, beats: [{ at: 1 }], ...(adjust && { adjust })
	});
	let deck: DeckJson = { v: 1, id: 'demo', title: '덱', theme: 'default', canvas: { w: 1280, h: 720 }, segments: [segment('a'), segment('b')] };
	let at: PreviewTargetJson = { segment: 'a', beat: 0 };
	let writable = true;
	let seq = 1;
	const generation = { id: '1'.repeat(16), player: '', scenes: {}, themes: {}, sceneMetas: { scenes: [meta] } };
	const drawing = (): PreviewResultJson => ({
		type: 'preview-drawn', generation: generation.id, document: '2'.repeat(32), seq, load: 1, segment: at.segment, at: 0, progress: 0, time: 0, transition: null,
		warnings: [], layout: { batch: 1, s: 0.5, ox: 0, oy: 0, width: 640, height: 360, dpr: 1 }
	});
	let drawn: PreviewResultJson | null = drawing();
	let error: string | null = null;
	const current = (): EditorView => ({
		deck, peek: null, segment: deck.segments.find(({ id }) => id === at.segment) ?? null, chosen: [at.segment], target: at, generation, previews: {}, writable, readOnly: !writable, warnings: [],
		preview: drawn ? { pending: false, result: drawn, error: null } : error ? { pending: false, result: null, error } : { pending: true, result: null, error: null }, revision: 1, acts: 1, library: 1, savedTag: null
	});
	const draft = vi.fn();
	const commit = vi.fn((op: EditJson) => {
		const result = applyEdit(deck, op, generation.sceneMetas);
		if (!result.ok) return false;
		deck = result.deck;
		drawn = null;
		return true;
	});
	const actions: EditorActions = {
		current, commit, cancel: vi.fn(), preview: vi.fn(() => true), select: vi.fn(), choose: vi.fn(), notify: vi.fn(), draft: () => draft, lost: vi.fn(),
		saved: async () => true, presentCopy: vi.fn(), withCommit: (run) => run(), freshId: () => 'x', media: vi.fn(),
		transfer: vi.fn(), stands: vi.fn(), takeBack: vi.fn(), forget: vi.fn(), unsent: vi.fn()
	};
	const tool = createElementTool(actions);
	const stop = tool.connect(frame);
	stops.push(stop);
	const sync = (paused = false, box: number | null = null) => tool.sync(current(), paused, box);
	const reply = (data: object, to = sent.at(-1)) => window.dispatchEvent(new MessageEvent('message', {
		source, origin: location.origin, data: { ...to, type: 'element-state', ...data }
	}));
	const answer = (next: PickedJson | null, grid: ColumnsJson | null = null) => reply({ picked: next, columns: grid });
	const redraw = (box: number | null = null) => {
		seq++;
		drawn = drawing();
		sync(false, box);
	};
	sync();
	answer(null);
	return {
		tool, sent, sync, reply, answer, redraw, commit, draft, notify: actions.notify,
		/** 요소 하나를 누르고 무대가 답한다 */
		pick(next: PickedJson | null, grid: ColumnsJson | null = null) {
			tool.pick({ x: 1, y: 2 });
			answer(next, grid);
		},
		/** 다른 탭이나 되돌리기가 덱을 바꾼다 */
		replace(change: (deck: DeckJson) => DeckJson) {
			deck = change(deck);
			drawn = null;
			sync();
		},
		/** 다른 곳의 편집을 얹었고 무대는 다시 그리지 않는다 */
		join(change: (deck: DeckJson) => DeckJson) {
			deck = change(deck);
			sync();
		},
		go(segment: string, beat = 0) { at = { segment, beat }; drawn = null; sync(); },
		lock() { writable = false; sync(); },
		/** 구간으로 들어오는 전환을 본다 */
		watch(segment = 'a') { at = { segment, t: 0.5 }; drawn = null; sync(); },
		/** 무대가 그리지 못했다 */
		fail() { drawn = null; error = '무대가 답하지 않습니다.'; sync(); },
		get marks() { return deck.segments.find(({ id }) => id === 'a')?.marks; },
		get adjust() { return deck.segments.find(({ id }) => id === 'a')?.adjust; },
		get other() { return deck.segments.find(({ id }) => id === 'b')?.adjust; },
		/** 속성 칸에서 내용을 고친다 */
		write(props: JsonObject) { commit({ kind: 'setProps', id: 'a', props: { title: '제목', points: ['가', '나', '다'], ...props } }); sync(); },
		get acts() { return sent.map(({ act }) => act); }
	};
}

const stops: (() => void)[] = [];
beforeEach(() => {
	vi.useFakeTimers();
});
afterEach(() => {
	for (const stop of stops.splice(0)) stop();
	document.body.replaceChildren();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

// 무대는 모르는 칸이 든 말을 버린다. 부르는 쪽이 자리에 다른 값을 함께 실어도 좌표만 보낸다
it('가리키고 고를 때는 좌표만 보낸다', () => {
	const h = open();
	const at = { x: 3, y: 4, scale: 0.5 };
	h.tool.point(at);
	expect(h.sent.at(-1)).not.toHaveProperty('scale');
	h.tool.pick(at);
	expect(h.sent.at(-1)).not.toHaveProperty('scale');
	h.redraw();
	expect(h.sent.at(-1)).toMatchObject({ act: 'pick', x: 3, y: 4 });
	expect(h.sent.at(-1)).not.toHaveProperty('scale');
});

describe('시작하는 쪽', () => {
	it.each([
		['항목에 글자 값이 있으면 이 글만', { own: 1, all: 0 }, [{ at: '/points', size: 30 }, { at: '/points/1', text: '나', size: 40 }], false],
		['칸 전체에 글자 값이 있으면 이 칸의 글 모두', { own: 1, all: 0 }, [{ at: '/points', size: 30 }, { at: '/points/1', text: '나', move: [1, 2] }], true],
		['값이 없고 다른 글이 보이지 않으면 이 칸의 글 모두', { list: { at: '/points', shown: 0 } }, [], true],
		['값이 없고 다른 글이 함께 보이면 이 글만', {}, [], false],
		['목록의 글이 아니면 늘 이 글만', { list: null }, [], false]
	] satisfies [string, Partial<PickedJson>, AdjustJson[], boolean][])('%s', (_, over, adjust, whole) => {
		expect(startsWithList(point(over), adjust)).toBe(whole);
	});
});

describe('고르기', () => {
	it('누른 자리를 묻고 답을 기다리는 동안에도 고르는 중이다. 빈 곳이면 놓는다', () => {
		const h = open();
		h.tool.pick({ x: 10, y: 20 });
		expect(h.sent.at(-1)).toMatchObject({ act: 'pick', x: 10, y: 20, seq: 1 });
		expect([h.tool.holding, h.tool.picked]).toEqual([true, null]);
		h.answer(picked());
		expect(h.tool.picked?.place).toEqual({ at: '/title' });
		h.pick(null);
		expect(h.tool.holding).toBe(false);
	});

	it('다른 구간이나 멈춤점으로 간 뒤에 온 답은 쓰지 않는다', () => {
		const h = open();
		h.tool.pick({ x: 10, y: 20 });
		const late = h.sent.at(-1);
		h.go('b');
		h.reply({ picked: picked(), columns }, late);
		expect([h.tool.picked, h.tool.columns, h.tool.holding]).toEqual([null, null, false]);
		h.redraw();
		expect(h.sent.at(-1)).toMatchObject({ act: 'look', place: null, segment: 'b' });
		h.reply({ picked: picked(), columns }, late);
		expect(h.tool.picked).toBeNull();
	});

	it('답을 받기 전에 그림이 바뀌면 새 그림에서 다시 누른다. 다시 그리는 동안 누른 것도 같다', () => {
		const h = open();
		h.tool.pick({ x: 10, y: 20 });
		h.redraw();
		expect(h.sent.at(-1)).toMatchObject({ act: 'pick', x: 10, y: 20, seq: 2 });
		h.answer(picked());
		h.replace((deck) => ({ ...deck, title: '바깥' }));
		h.tool.up();
		h.redraw();
		expect(h.sent.at(-1)).toMatchObject({ act: 'look', place: { at: '/title' } });
		h.answer(picked());
		expect(h.sent.at(-1)?.act).toBe('up');
		h.answer(picked());
		h.replace((deck) => ({ ...deck, title: '또 바깥' }));
		const { length } = h.sent;
		h.tool.pick({ x: 30, y: 40 });
		expect([h.tool.holding, h.sent.length]).toEqual([true, length]);
		h.redraw();
		expect(h.sent.at(-1)).toMatchObject({ act: 'pick', x: 30, y: 40 });
	});

	it('무대가 그리지 못한 때에 누른 것은 고르는 중으로 남기지 않는다', () => {
		const h = open();
		h.fail();
		h.tool.pick({ x: 10, y: 20 });
		expect(h.tool.holding).toBe(false);
	});

	it('이어서 다른 자리를 누른 것은 무대가 앞의 누르기를 잊게 한 뒤 묻는다. 같은 글이어도 위 묶음으로 올라가지 않는다', () => {
		const h = open();
		h.tool.pick({ x: 10, y: 20 });
		const early = h.sent.at(-1);
		h.tool.pick({ x: 50, y: 20 }, true);
		expect(h.sent.slice(-2)).toMatchObject([{ act: 'look', place: null }, { act: 'pick', x: 50, y: 20 }]);
		h.reply({ picked: null, columns: null }, h.sent.at(-2));
		h.reply({ picked: picked({ text: '앞의 답' }), columns: null }, early);
		expect([h.tool.holding, h.tool.picked]).toEqual([true, null]);
		h.answer(picked());
		expect(h.tool.picked?.text).toBe('제목');
	});

	it('무대가 답하지 않으면 2초 뒤에 그만둔다', () => {
		const h = open();
		h.pick(null, columns);
		h.tool.pick({ x: 1, y: 1 });
		vi.advanceTimersByTime(2000);
		expect(h.tool.columns).toEqual(columns);
		expect(h.tool.holding).toBe(false);
	});

	it('새 그림에서는 같은 요소를 다시 찾는다. 글을 고쳤으면 그 번호로, 「모두」면 지금 보이는 글로 찾는다', () => {
		const h = open();
		h.pick(point());
		h.tool.whole = true;
		h.replace((deck) => ({ ...deck, segments: deck.segments.map((row) => ({ ...row, props: { ...row.props, points: ['가', '새 글', '다'] } })) }));
		h.redraw();
		expect(h.sent.at(-1)).toMatchObject({ act: 'look', place: { at: '/points/1', text: '나' } });
		h.answer(null);
		expect(h.sent.at(-1)).toHaveProperty('place', { at: '/points/1' });
		h.answer(null);
		expect(h.sent.at(-1)).toMatchObject({ act: 'look', place: { at: '/points' } });
		h.answer(point({ place: { at: '/points/0', text: '가' }, text: '가' }));
		expect(h.tool.whole).toBe(true);
		expect(h.tool.picked?.text).toBe('가');
	});

	it('새로 고른 것만 고른 횟수로 센다. 그림이 바뀌어 같은 요소를 다시 찾으면 자리의 글이 달라져도 세지 않는다', () => {
		const h = open([{ at: '/points/1', text: '나', size: 40 }]);
		expect(h.tool.picks).toBe(0);
		h.pick(point());
		expect(h.tool.picks).toBe(1);
		h.replace((deck) => ({ ...deck, segments: deck.segments.map((row) => ({ ...row, props: { ...row.props, points: ['가', '다', '나'] } })) }));
		h.redraw();
		h.answer(point({ place: { at: '/points/2', text: '나' } }));
		expect(h.tool.picked?.place.at).toBe('/points/2');
		expect(h.tool.picks).toBe(1);
		h.pick(null);
		expect(h.tool.picks).toBe(1);
		h.pick(point());
		h.tool.up();
		h.answer(picked());
		h.tool.choose({ at: '/points/1', text: '나' });
		h.answer(point());
		expect(h.tool.picks).toBe(4);
		// 답을 받기 전에 그림이 바뀌었으면 새 그림에서 고른 것이다
		h.tool.pick({ x: 10, y: 20 });
		h.redraw();
		h.answer(point());
		expect(h.tool.picks).toBe(5);
	});

	it('두 번 누른 글을 고치는 칸을 알린다. 이미 고른 글이어도 위 묶음으로 올라가지 않고, 답이 오기 전에는 알리지 않는다', () => {
		const h = open();
		h.pick(point());
		expect(h.tool.field).toBe('/points/1');
		h.tool.write({ x: 10, y: 20 });
		expect(h.sent.slice(-2)).toMatchObject([{ act: 'look', place: null }, { act: 'pick', x: 10, y: 20 }]);
		expect([h.tool.goal, h.tool.trips]).toEqual([null, 0]);
		h.answer(point());
		expect([h.tool.goal, h.tool.trips, h.tool.picks]).toEqual([{ at: '/points/1' }, 1, 2]);
		h.tool.arrive();
		expect([h.tool.goal, h.tool.trips]).toEqual([null, 1]);
		// 단추로 가면 묻지 않고 바로 간다. 목록에서 다른 항목을 열어 두었어도 따라오게 새로 고른 것으로 센다
		const { length } = h.sent;
		h.tool.write();
		expect([h.tool.goal, h.tool.picks, h.sent.length]).toEqual([{ at: '/points/1' }, 3, length]);
	});

	it.each([
		['고칠 칸이 없는 글', point({ place: { at: '1/2', text: '장면이 적은 글', tag: 'p', of: 1 }, list: null, text: '장면이 적은 글' })],
		['글이 아닌 묶음', picked({ place: { at: '1', tag: 'div', of: 1 }, text: '' })], ['빈 자리', null]
	])('%s을 두 번 누르면 어디로도 가지 않는다', (_, found) => {
		const h = open();
		h.tool.write({ x: 1, y: 2 });
		h.answer(found);
		expect([h.tool.field, h.tool.goal, h.tool.trips]).toEqual([null, null, 0]);
		h.tool.write();
		expect(h.tool.goal).toBeNull();
		// 이어서 누른 다른 글로 앞의 일이 넘어가지 않는다
		h.pick(point());
		expect(h.tool.goal).toBeNull();
	});

	it('답을 기다리는 사이 다른 것을 누르거나 다른 구간으로 가면 글을 고치러 가지 않는다. 다시 그리는 동안 두 번 누른 것은 새 그림에서 간다', () => {
		const h = open();
		h.tool.write({ x: 1, y: 2 });
		h.tool.pick({ x: 50, y: 2 });
		h.answer(point());
		expect(h.tool.goal).toBeNull();
		h.tool.write({ x: 1, y: 2 });
		h.go('b');
		h.redraw();
		h.answer(picked());
		expect(h.tool.goal).toBeNull();
		h.tool.write({ x: 1, y: 2 });
		h.redraw();
		h.answer(picked());
		expect(h.tool.goal).toEqual({ at: '/title' });
		h.tool.arrive();
		h.lock();
		h.tool.write();
		expect(h.tool.goal).toBeNull();
	});

	it('내용 칸에 글을 적는 동안의 그림에서도 고른 채로 남는다. 덱은 아직 그대로다', () => {
		const h = open();
		h.pick(point());
		h.redraw();
		h.answer(null);
		expect(h.sent.at(-1)).toHaveProperty('place', { at: '/points/1' });
		h.answer(point({ place: { at: '/points/1', text: '나무' }, text: '나무' }));
		expect(h.tool.picked?.text).toBe('나무');
	});

	it('고친 요소의 목록에서 고르면 그 항목의 자리만 묻는다', () => {
		const h = open([{ at: '/points/1', text: '나', size: 40 }]);
		h.tool.choose({ at: '/points/1', text: '나' });
		expect(h.sent.at(-1)).toHaveProperty('place', { at: '/points/1', text: '나' });
		h.answer(point({ own: 0 }));
		expect(h.tool.own?.size).toBe(40);
	});

	it('전환을 보는 동안에는 고르지 않는다. 멈춤점에서 답을 기다리던 누름도 돌아와 다시 묻지 않는다', () => {
		const h = open();
		h.tool.pick({ x: 10, y: 20 });
		h.watch();
		h.redraw();
		expect(h.tool.holding).toBe(false);
		h.tool.pick({ x: 10, y: 20 });
		expect([h.tool.inTransition, h.tool.holding, h.acts.filter((act) => act === 'pick').length]).toEqual([true, false, 1]);
		h.go('a');
		h.redraw();
		expect(h.tool.inTransition).toBe(false);
		expect(h.sent.at(-1)).toMatchObject({ act: 'look', place: null });
	});

	it('멈춤점에서 고른 요소는 전환을 보는 동안에도 고칠 수 있고, 돌아오면 다시 찾는다', () => {
		const h = open();
		h.pick(picked());
		h.watch();
		h.redraw();
		expect([h.tool.holding, h.tool.editable]).toEqual([true, true]);
		h.tool.up();
		expect(h.tool.change('letters', { size: 40 })).toBe('');
		expect(h.adjust).toEqual([{ at: '/title', size: 40 }]);
		h.go('a');
		h.redraw();
		expect(h.sent.at(-1)).toMatchObject({ act: 'look', place: { at: '/title' } });
		h.answer(picked({ own: 0 }));
		expect([h.sent.at(-1)?.act, h.tool.own?.size]).toEqual(['look', 40]);
	});

	it('전환을 보는 동안 덱이 바뀌면 멈춤점으로 돌아올 때까지 고른 요소와 단을 고치지 않고, 기다리라고 하지 않는다', () => {
		const h = open([{ at: '/title', size: 34 }]);
		h.pick(picked({ own: 0 }), columns);
		h.watch();
		h.redraw();
		// 이 도구가 바꾼 덱은 무엇이 바뀌었는지 안다
		expect([h.tool.change('letters', { size: 36 }), h.tool.spread()]).toEqual(['', { count: 1, cleared: false }]);
		h.sync();
		expect([h.tool.away, h.adjust, h.other]).toEqual(['', [{ at: '/title', size: 36 }], [{ at: '/title', size: 36 }]]);
		h.write({ title: '새 제목' });
		const away = '멈춘 장면으로 돌아오면 고칠 수 있습니다.';
		expect(h.tool.away).toBe(away);
		expect([
			h.tool.change('letters', { size: 50 }), h.tool.change('letters', { size: 50 }, true), h.tool.change('columns', { swap: true }), h.tool.reset(), h.tool.spread()
		]).toEqual(Array.from({ length: 5 }, () => away));
		expect([h.tool.grab('move', 0), h.commit.mock.calls.length]).toEqual([false, 3]);
		// 다른 요소의 값을 되돌리는 일은 고른 요소를 다시 찾지 않아도 된다
		expect([h.tool.remove({ at: '/title' }), h.adjust]).toEqual(['', undefined]);
		h.go('a');
		h.redraw();
		h.answer(picked());
		expect([h.tool.away, h.tool.change('letters', { size: 50 })]).toEqual(['', '']);
	});

	it('가리킨 자리는 답을 받은 뒤 마지막 것 하나만 다시 묻는다', () => {
		const h = open();
		for (const x of [1, 2, 3]) h.tool.point({ x, y: 0 });
		expect(h.sent.filter(({ act }) => act === 'hover')).toMatchObject([{ x: 1 }]);
		h.reply({ over: { x: 1, y: 1, w: 1, h: 1 } });
		expect(h.sent.at(-1)).toMatchObject({ act: 'hover', x: 3 });
		h.tool.leave();
		h.reply({ over: { x: 1, y: 1, w: 1, h: 1 } });
		expect(h.tool.hover).toBeNull();
	});
});

describe('값', () => {
	it('적는 동안은 무대에만 걸고, 확정하면 한 번 저장한 뒤 새 그림을 기다린다', () => {
		const h = open();
		h.pick(picked());
		expect(h.tool.change('letters', { size: 40 }, true)).toBe('');
		vi.advanceTimersByTime(20);
		expect(h.sent.at(-1)).toMatchObject({ act: 'try', adjust: [{ at: '/title', size: 40 }] });
		h.reply({ box: { x: 1, y: 2, w: 3, h: 4 } });
		expect(h.tool.box).toEqual({ x: 1, y: 2, w: 3, h: 4 });
		expect(h.commit).not.toHaveBeenCalled();
		h.tool.change('letters', { size: 40 });
		h.sync();
		expect(h.adjust).toEqual([{ at: '/title', size: 40 }]);
		// 옛 자리로 튀지 않게 시도를 걷는 명령은 보내지 않는다
		expect(h.acts.slice(-1)).toEqual(['try']);
		expect(h.tool.box).toEqual({ x: 1, y: 2, w: 3, h: 4 });
		expect(h.tool.breaks).toBe(0);
		h.redraw();
		h.answer(picked({ own: 0 }));
		expect(h.tool.own).toEqual({ at: '/title', size: 40 });
		// 새 그림이 오기 전에 이어서 바꿔도 같은 항목에 얹는다
		h.tool.change('letters', { weight: 700 });
		h.tool.change('letters', { size: null });
		expect(h.adjust).toEqual([{ at: '/title', weight: 700 }]);
	});

	it('「이 칸의 글 모두」는 칸 전체에 적고 자리와 폭은 고른 글에 적는다. 원래대로는 둘 다 지운다', () => {
		const h = open([{ at: '/title', size: 50 }]);
		h.pick(point({ list: { at: '/points', shown: 0 } }));
		h.tool.change('letters', { size: 40 });
		h.tool.change('own', { width: 200 });
		expect(h.adjust).toEqual([{ at: '/title', size: 50 }, { at: '/points', size: 40 }, { at: '/points/1', text: '나', width: 200 }]);
		h.sync();
		expect([h.tool.own?.width, h.tool.all?.size]).toEqual([200, 40]);
		expect(h.tool.reset()).toBe('');
		expect(h.adjust).toEqual([{ at: '/title', size: 50 }]);
	});

	it('내용을 고친 뒤 다시 찾기 전에는 다른 구간에 적용하지 않는다. 그동안은 이 요소의 값을 모른다', () => {
		const moved = '요소를 다시 확인하는 중입니다. 잠시 뒤에 다시 시도하세요.';
		const h = open([{ at: '/points/1', text: '나', size: 34 }]);
		h.pick(point({ own: 0 }));
		h.write({ points: ['가', '고친 글', '다'] });
		expect([h.tool.own, h.tool.spread(), h.other]).toEqual([undefined, moved, [{ at: '/points/1', text: '나', size: 34 }]]);
		h.redraw();
		h.answer(point({ own: 0, place: { at: '/points/1', text: '고친 글' }, text: '고친 글' }));
		expect(h.tool.change('letters', { size: 40 })).toBe('');
		expect([h.tool.spread(), h.other]).toEqual([{ count: 1, cleared: false }, [{ at: '/points/1', text: '나', size: 40 }]]);
		// 다른 구간만 바뀌었으므로 이어서 고칠 수 있다. 값이 없는 요소면 그 구간들에서도 지운다
		expect(h.tool.reset()).toBe('');
		h.sync();
		expect([h.tool.spread(), h.other]).toEqual([{ count: 1, cleared: true }, undefined]);
	});

	it('어느 글의 값인지 잃은 값은 고른 요소의 값으로 보이지 않고, 새로 적으면 새 값이 대신한다', () => {
		const lost: AdjustJson = { at: '1/2', text: '나', tag: 'p', of: 0, size: 34, weight: 700 };
		const h = open([lost]);
		h.pick(point({ place: { at: '1/2', text: '나', tag: 'p', of: 3 }, list: null }));
		expect(h.tool.own).toBeUndefined();
		// 처음 값으로 돌아온 것은 적을 값이 없으므로 잃은 값을 지우지 않는다
		h.tool.change('letters', { size: null });
		expect(h.adjust).toEqual([lost]);
		h.tool.change('letters', { size: 40 });
		expect(h.adjust).toEqual([{ at: '1/2', text: '나', tag: 'p', of: 3, size: 40 }]);
	});

	it('무대가 찾은 항목이 다른 꼴의 자리로 적혀 있어도 그 항목을 고친다', () => {
		const h = open([{ at: '1/1', tag: 'h1', of: 1, size: 50 }]);
		h.pick(picked({ own: 0 }));
		h.tool.change('letters', { size: 60 });
		expect(h.adjust).toEqual([{ at: '/title', size: 60 }]);
	});

	it.each(['바깥 변경', '비율 변경'])('적는 중에 덱이 바뀌면(%s) 저장하지 않고 걷은 뒤 칸을 다시 연다', (kind) => {
		const h = open();
		h.pick(picked());
		h.tool.change('letters', { size: 40 }, true);
		vi.advanceTimersByTime(20);
		h.replace((deck) => (kind === '비율 변경' ? { ...deck, canvas: { w: 1280, h: 800 } } : { ...deck, title: '바깥' }));
		expect(h.tool.breaks).toBe(1);
		expect(h.tool.change('letters', { size: 40 })).toContain('다시 확인');
		expect(h.commit).not.toHaveBeenCalled();
		h.redraw();
		h.answer(picked());
		expect(h.acts.at(-1)).toBe('look');
		expect(h.tool.box).toEqual(picked().box);
		expect(h.tool.change('letters', { size: 40 })).toBe('');
	});

	it('창 크기만 바뀌면 적던 값을 새 그림에 다시 건다', () => {
		const h = open();
		h.pick(picked());
		h.tool.change('letters', { size: 40 }, true);
		vi.advanceTimersByTime(20);
		h.redraw();
		h.answer(picked());
		expect(h.sent.at(-1)).toMatchObject({ act: 'try', adjust: [{ at: '/title', size: 40 }] });
		expect(h.tool.breaks).toBe(0);
	});

	it('값이 그대로면 저장하지 않고 걸어 본 것만 걷는다. 덱이 받지 않는 값은 까닭을 낸다', () => {
		const h = open([{ at: '/title', size: 40 }]);
		h.pick(picked({ own: 0 }));
		h.tool.change('letters', { size: 60 }, true);
		vi.advanceTimersByTime(20);
		expect(h.tool.change('letters', { size: 40 })).toBe('');
		expect(h.sent.at(-1)).toMatchObject({ act: 'try', adjust: null });
		expect(h.tool.change('letters', { size: 9999 })).not.toBe('');
		expect(h.commit).not.toHaveBeenCalled();
	});
});

describe('끌기', () => {
	it('끄는 동안은 프레임마다 마지막 자리 하나만 걸고, 놓을 때 한 번 저장한다', () => {
		const h = open();
		h.pick(picked());
		expect(h.tool.grab('move', 5)).toBe(true);
		for (const x of [10, 20, 30]) h.tool.drag({ x, y: 5 });
		vi.advanceTimersByTime(20);
		expect(h.sent.filter(({ act }) => act === 'try')).toMatchObject([{ adjust: [{ at: '/title', move: [30, 5] }] }]);
		h.tool.drop(true);
		expect(h.commit).toHaveBeenCalledTimes(1);
		expect(h.adjust).toEqual([{ at: '/title', move: [30, 5] }]);
	});

	it.each(['바깥 변경', '다른 구간', '읽기 전용', '새 그림'])('끄는 중에 %s(으)로 바뀌면 손을 놓고 저장하지 않는다', (kind) => {
		const h = open();
		h.pick(picked());
		h.tool.grab('move', 5);
		h.tool.drag({ x: 30, y: 5 });
		vi.advanceTimersByTime(20);
		if (kind === '바깥 변경') h.replace((deck) => ({ ...deck, title: '바깥' }));
		else if (kind === '다른 구간') h.go('b');
		else if (kind === '읽기 전용') h.lock();
		else h.redraw();
		expect([h.tool.dragging, h.tool.guides]).toEqual([false, { x: null, y: null }]);
		h.tool.drag({ x: 40, y: 5 });
		h.tool.drop(true);
		expect(h.commit).not.toHaveBeenCalled();
		if (kind === '읽기 전용') expect(h.sent.at(-1)).toMatchObject({ act: 'try', adjust: null });
	});

	it('다른 곳의 편집을 얹어도 지금 구간이 그대로면 끌던 손을 놓지 않고, 얹은 덱에 저장한다', () => {
		const h = open();
		h.pick(picked());
		h.tool.grab('move', 5);
		h.tool.drag({ x: 30, y: 5 });
		const edit = (deck: DeckJson, id: string, title: string): DeckJson =>
			({ ...deck, segments: deck.segments.map((row) => (row.id === id ? { ...row, props: { ...row.props, title } } : row)) });
		h.join((deck) => edit(deck, 'b', '바깥'));
		expect([h.tool.dragging, h.tool.breaks]).toEqual([true, 0]);
		h.tool.drag({ x: 40, y: 5 });
		h.tool.drop(true);
		expect(h.adjust).toEqual([{ at: '/title', move: [40, 5] }]);
		expect(h.commit).toHaveBeenCalledTimes(1);
		h.redraw();
		h.answer(picked({ own: 0 }));
		h.tool.grab('move', 5);
		h.tool.drag({ x: 30, y: 5 });
		h.join((deck) => edit(deck, 'a', '바깥'));
		expect([h.tool.dragging, h.tool.breaks]).toEqual([false, 1]);
	});

	it('칸 전체를 옮겨 둔 목록에서 글 하나를 옮기면 보이던 자리에서 이어 가고, 그 자리로 돌아오면 그 글의 값을 지운다', () => {
		const list = { at: '/points', move: [100, 0] } satisfies AdjustJson;
		const h = open([list]);
		h.pick(point({ all: 0 }));
		h.tool.grab('move', 5);
		h.tool.drag({ x: 10, y: 0 });
		h.tool.drop(true);
		const one = { at: '/points/1', text: '나' };
		expect(h.adjust).toEqual([list, { ...one, move: [110, 0] }]);
		h.redraw();
		h.answer(point({ own: 1, all: 0 }));
		expect(h.tool.move).toEqual([110, 0]);
		expect(h.tool.moveTo([0, 0])).toBe('');
		expect(h.adjust).toEqual([list, { ...one, move: [0, 0] }]);
		h.redraw();
		h.answer(point({ own: 1, all: 0 }));
		expect(h.tool.move).toEqual([0, 0]);
		h.tool.moveTo([100, 0]);
		h.sync();
		expect(h.adjust).toEqual([list]);
		expect(h.tool.move).toEqual([100, 0]);
	});

	it('Esc 로 그만두면 걸어 본 것을 걷는다', () => {
		const h = open();
		h.pick(picked());
		h.tool.grab('width', 5);
		h.tool.drag({ x: 30, y: 5 });
		vi.advanceTimersByTime(20);
		h.tool.drop(false);
		expect(h.sent.at(-1)).toMatchObject({ act: 'try', adjust: null });
		expect(h.commit).not.toHaveBeenCalled();
	});

	it('옮겨지지 않는 요소와 읽기 전용, 재는 중에는 끌지 않는다', () => {
		const h = open();
		h.pick(picked({ shift: null, width: null }));
		expect([h.tool.grab('move', 5), h.tool.grab('width', 5), h.tool.grab('columns', 5)]).toEqual([false, false, false]);
		h.pick(picked());
		h.tool.pick({ x: 5, y: 5 });
		expect(h.tool.grab('move', 5)).toBe(false);
		h.answer(picked());
		h.lock();
		expect(h.tool.grab('move', 5)).toBe(false);
	});

	it('단을 끌면 단 묶음에 적고, 고른 요소가 없어도 된다', () => {
		const h = open([{ at: '/title', size: 50 }]);
		h.pick(null, columns);
		expect(h.tool.grab('columns', 5)).toBe(true);
		h.tool.drag({ x: 100, y: 0 });
		expect(h.tool.split).toBeCloseTo(748);
		h.tool.drop(true);
		expect(h.adjust).toEqual([{ at: '/title', size: 50 }, { ...columns.place, cols: [60, 40] }]);
	});

	it('0.6초 안에 이어 누른 화살표는 편집 한 단계다. 그동안 아직 저장하지 않았음을 알린다', () => {
		const h = open([{ at: '/title', move: [5, 5] }]);
		h.pick(picked({ own: 0 }));
		h.tool.nudge('move', 1, 0);
		vi.advanceTimersByTime(500);
		h.tool.nudge('move', 0, 10);
		vi.advanceTimersByTime(500);
		expect([h.commit.mock.calls.length, h.draft.mock.calls.length]).toEqual([0, 0]);
		vi.advanceTimersByTime(100);
		expect([h.commit.mock.calls.length, h.draft.mock.calls.length]).toEqual([1, 1]);
		expect(h.adjust).toEqual([{ at: '/title', move: [6, 15] }]);
	});

	it('자유 배치에서는 상자 도구가 고른 글 상자를 따라간다. 무대가 상자의 자리로 답해도 다시 묻지 않고, 안 보이던 상자는 다음 그림에서 찾는다', () => {
		const h = open();
		h.replace((deck) => ({ ...deck, segments: deck.segments.map((row) => ({
			...row, scene: 'free-layout', props: { boxes: [{ kind: 'text', text: '글' }, { kind: 'image', text: '' }, { kind: 'text', text: '끝' }] }
		})) }));
		h.redraw(0);
		expect(h.sent.at(-1)).toMatchObject({ act: 'look', place: { at: '/boxes/0/text' } });
		h.answer(picked({ place: { at: '/boxes/0', text: '글' }, text: '글' }));
		const { length } = h.sent;
		h.sync(false, 0);
		expect([h.sent.length, h.tool.picked?.text]).toEqual([length, '글']);
		h.sync(false, 1);
		expect(h.tool.picked).toBeNull();
		h.sync(false, 2);
		h.answer(null);
		h.sync(false, 2);
		expect(h.sent.at(-1)).toMatchObject({ act: 'look', place: { at: '/boxes/2/text' } });
		h.redraw(2);
		expect(h.sent.at(-1)).toMatchObject({ act: 'look', seq: 3, place: { at: '/boxes/2/text' } });
	});

	it('핀을 찍거나 시간축을 훑으면 걸어 본 것을 걷고 고른 요소는 기억한다', () => {
		const h = open();
		h.pick(picked());
		h.tool.nudge('move', 1, 0);
		vi.advanceTimersByTime(20);
		h.sync(true);
		expect(h.sent.at(-1)).toMatchObject({ act: 'try', adjust: null });
		expect([h.tool.editable, h.tool.picked !== null, h.commit.mock.calls.length]).toEqual([false, true, 0]);
		h.sync();
		expect(h.sent.at(-1)).toMatchObject({ act: 'look', place: { at: '/title' } });
	});
});

it('바로 요청할 요소는 화면에서 다시 잰 뒤에만 내보내고, 원본 칸이 바뀌어 앞 그림을 쓰는 동안에는 내보내지 않는다', () => {
	const h = open();
	h.pick(picked());
	expect(h.tool.requestPoint?.object).toMatchObject({ from: '/title', data: { text: '제목' } });
	h.redraw();
	expect(h.tool.requestPoint).toBeNull();
	h.answer(picked());
	expect(h.tool.requestPoint?.region).toEqual(picked().box);
	h.join((deck) => ({ ...deck, segments: deck.segments.map((segment) =>
		segment.id === 'a' ? { ...segment, props: { ...segment.props, title: '다른 제목' } } : segment) }));
	expect(h.tool.requestPoint).toBeNull();
});

describe('서식 복사', () => {
	const fonts = { families: [{ name: 'body', label: '본문', weights: [300, 400, 700] }], heading: 'body', mono: null, body: 'body' };

	it('서식 복사로 요점의 글자 크기를 바꿔도 대상의 부분 강조는 남는다', () => {
		const h = open([{ at: '/title', size: 31 }]);
		const marks = [{ at: '/points/1', text: '나', accent: true }] as const;
		h.replace(deck => ({ ...deck, segments: deck.segments.map(row => ({ ...row, marks: [...marks] })) }));
		h.redraw();
		h.answer(null);
		h.pick(picked({ own: 0 }));
		h.tool.copyFormat();
		h.pick(point());
		expect(h.adjust?.at(-1)).toMatchObject({ at: '/points/1', size: 31 });
		expect(h.marks).toEqual(marks);
	});

	it('같은 구간의 다른 버전으로는 같은 자리에도 옮기고, 원본을 다시 누르면 복사를 끝낸다', () => {
		const h = open([{ at: '/title', size: 31, font: 'mono' }]);
		h.pick(picked({ own: 0 }));
		h.tool.copyFormat();
		h.pick(picked({ own: 0 }));
		expect(h.tool.copying).toBe(false);
		expect(h.commit).not.toHaveBeenCalled();
		h.tool.copyFormat();
		h.replace((deck) => {
			const next = structuredClone(deck);
			const first = next.segments[0];
			if (first) {
				first.take = 'second';
				delete first.adjust;
			}
			return next;
		});
		h.redraw();
		h.answer(null);
		h.pick(picked());
		expect(h.adjust).toEqual([{ at: '/title', size: 31, font: 'mono' }]);
	});

	it('무대가 덮은 차례로 상위 요소와 글의 값을 모으고, 대상의 위치는 건드리지 않는다', () => {
		const group = { at: '1', tag: 'div', size: 44, weight: 700 };
		const target = { at: '/title', size: 31, weight: 400, width: 200 };
		const h = open([group, { at: '/points/1', text: '나', weight: 300 }, target]);
		h.pick(point({ own: 1, letterItems: [0, 1] }));
		h.tool.copyFormat(fonts);
		h.pick(picked({ own: 2 }));
		expect(h.adjust?.[2]).toEqual({ ...target, weight: 300, size: 44 });
	});

	it('대상의 상위 요소가 나중에 덮는 값은 그 글에 따로 적은 값을 건드리지 않고 알린다', () => {
		const target = { at: '/points/1', text: '나', size: 23 };
		const h = open([{ at: '/title', size: 31 }, target, { at: '1', tag: 'div', size: 44 }]);
		h.pick(picked({ own: 0 }));
		h.tool.copyFormat();
		h.pick(point({ own: 1, letterItems: [1, 2] }));
		expect(h.adjust?.[1]).toEqual(target);
		expect(h.notify).toHaveBeenCalledWith('상위 요소의 크기 설정은 남습니다.');
	});

	it('목록 전체와 상위 요소에 남는 값을 자리마다 나눠 알리고, 둘 다 적힌 값은 화면에 남는 쪽만 적는다', () => {
		const h = open([{ at: '/points', size: 33, align: 'center' }, { at: '1', tag: 'div', size: 44, weight: 700 }]);
		h.pick(picked());
		h.tool.copyFormat();
		h.pick(point({ all: 0, letterItems: [0, 1] }));
		expect(h.commit).not.toHaveBeenCalled();
		expect(h.notify).toHaveBeenCalledWith('목록 전체의 정렬, 상위 요소의 크기·굵기 설정은 남습니다.');
	});

	it('맞춘 굵기가 붙일 글의 기본값과 같으면 따로 적지 않는다', () => {
		const h = open([{ at: '/title', size: 31, weight: 420 }, { at: '/points/1', text: '나', weight: 700 }]);
		h.pick(picked({ own: 0 }));
		h.tool.copyFormat(fonts);
		h.pick(point({ own: 1 }));
		expect(h.adjust?.[1]).toEqual({ at: '/points/1', text: '나', size: 31 });
	});

	it('글꼴 목록을 읽지 못하면 굵기는 그대로 두고 알린다', () => {
		const h = open([{ at: '/title', weight: 800 }, { at: '/points/1', text: '나', weight: 400 }]);
		h.pick(picked({ own: 0 }));
		h.tool.copyFormat(null);
		h.pick(point({ own: 1 }));
		expect(h.adjust?.[1]?.weight).toBe(400);
		expect(h.notify).toHaveBeenCalledWith(expect.stringContaining('굵기'));
	});

	it('제목 글꼴은 역할로 옮기되 이미 제목인 글에는 적지 않는다', () => {
		const title = { ...letters, role: 'heading' as const };
		const heading = { now: title, without: title, scene: title };
		const h = open();
		h.pick(picked({ letters: heading }));
		h.tool.copyFormat();
		h.pick(point({ letters: heading }));
		expect(h.commit).not.toHaveBeenCalled();
		h.tool.copyFormat();
		h.pick(picked());
		expect(h.adjust).toEqual([{ at: '/title', font: 'heading' }]);
	});

	it('글꼴에 없는 굵기는 가장 가까운 값으로 옮긴다', () => {
		const h = open([{ at: '/title', weight: 800 }]);
		h.pick(picked({ own: 0 }));
		h.tool.copyFormat(fonts);
		h.pick(point());
		expect(h.adjust?.[1]?.weight).toBe(700);
	});

	it('목록에 남는 값을 알리고 「이 칸의 글 모두」로 복원하면 자리와 폭을 남긴다', () => {
		const h = open([{ at: '/points', size: 33, width: 200 }, { at: '/points/0', text: '가', weight: 700 }]);
		h.pick(picked());
		h.tool.copyFormat();
		h.pick(point({ all: 0 }));
		expect(h.notify).toHaveBeenCalledWith(expect.stringContaining('크기'));
		expect(h.commit).not.toHaveBeenCalled();
		h.tool.whole = true;
		expect(h.tool.hasFormat).toBe(true);
		expect(h.tool.resetFormat()).toBe('');
		expect(h.adjust).toEqual([{ at: '/points', width: 200 }]);
	});

	it('글과 목록에 직접 지정한 값만 옮긴다. 목록 전체가 선택돼도 대상 한 곳의 글자만 한 번 바꾼다', () => {
		const list = { at: '/points', size: 30, font: 'heading' };
		const one = { at: '/points/1', text: '나', weight: 700, move: [10, 15], width: 210 } satisfies AdjustJson;
		const target = { at: '/points/0', text: '가', move: [5, 1], width: 230 } satisfies AdjustJson;
		const h = open([list, one, target]);
		h.pick(point({ all: 0, own: 1 }));
		h.tool.copyFormat(fonts);
		h.go('b');
		h.redraw();
		h.answer(null);
		expect(h.tool.copying).toBe(true);
		h.pick(point({ place: { at: '/points/0', text: '가' }, all: 0, own: 2 }));
		expect(h.tool.copying).toBe(false);
		expect(h.tool.whole).toBe(false);
		expect(h.other).toEqual([list, one, { ...target, size: 30, font: 'heading', weight: 700 }]);
		h.pick(picked());
		expect(h.commit).toHaveBeenCalledTimes(1);
	});

	it('정렬을 받지 못하는 글에 적용하고 알린다. 복원해도 자리와 폭은 남는다', () => {
		const source = { at: '/title', align: 'center', size: 42 } satisfies AdjustJson;
		const target = { at: '/points/1', text: '나', move: [3, 4], width: 160 } satisfies AdjustJson;
		const h = open([source, target]);
		h.pick(picked({ own: 0 }));
		h.tool.copyFormat();
		h.pick(point({ own: 1, aligns: false }));
		expect(h.notify).toHaveBeenCalledWith(expect.stringContaining('정렬'));
		expect(h.adjust).toEqual([source, { ...target, size: 42 }]);
		h.redraw();
		h.answer(point({ own: 1, aligns: false }));
		expect(h.tool.resetFormat()).toBe('');
		expect(h.adjust).toEqual([source, target]);
	});

	it('그림과 다시 그린 원본은 지나치고, 취소한 뒤에 온 답은 적용하지 않는다', () => {
		const h = open([{ at: '/title', weight: 800 }]);
		h.pick(picked({ own: 0 }));
		h.tool.copyFormat();
		h.redraw();
		h.answer(picked({ own: 0 }));
		h.pick(picked({ letters: null }));
		expect(h.tool.copying).toBe(true);
		h.tool.pick({ x: 2, y: 1 });
		h.tool.cancelFormat();
		h.answer(point());
		expect(h.commit).not.toHaveBeenCalled();
	});

	it('다른 슬라이드가 그려지기 전에 누른 Enter로 첫 글을 고른 뒤 Space로 적용한다', () => {
		const h = open([{ at: '/title', size: 45 }]);
		h.pick(picked({ own: 0 }));
		h.tool.copyFormat();
		h.go('b');
		h.tool.nextText();
		h.redraw();
		expect(h.sent.at(-1)).toMatchObject({ act: 'next-text', segment: 'b' });
		h.answer(point());
		expect(h.commit).not.toHaveBeenCalled();
		h.tool.applyFormat();
		expect(h.other).toContainEqual({ at: '/points/1', text: '나', size: 45 });
	});

	it('목표가 사라진 뒤 원래 번호에 들어온 글에는 적용하지 않고 덱을 떠나면 복사도 끝낸다', () => {
		const h = open([{ at: '/title', size: 45 }]);
		h.pick(picked({ own: 0 }));
		h.tool.copyFormat();
		h.tool.nextText();
		h.answer(point());
		h.replace((deck) => ({ ...deck, segments: deck.segments.map((row) => ({ ...row, props: { ...row.props, points: ['가', '다'] } })) }));
		h.redraw();
		expect(h.sent.at(-1)).toMatchObject({ act: 'look', place: null });
		h.answer(null);
		h.tool.applyFormat();
		expect(h.commit).not.toHaveBeenCalled();
		h.replace((deck) => ({ ...deck, id: 'another' }));
		expect(h.tool.copying).toBe(false);
	});

	it('다른 사람이 원본을 지워도 복사한 값은 남고 대상을 바꿔 그리면 이전 좌표를 다시 쓰지 않는다', () => {
		const h = open([{ at: '/title', size: 45 }]);
		h.pick(picked({ own: 0 }));
		h.tool.copyFormat();
		h.go('b');
		h.redraw();
		h.answer(null);
		h.tool.pick({ x: 3, y: 12 });
		const late = h.sent.at(-1);
		h.replace((deck) => ({ ...deck, segments: deck.segments.slice(1) }));
		h.redraw();
		expect(h.sent.at(-1)).toMatchObject({ act: 'look', place: null });
		h.reply({ picked: point(), columns: null }, late);
		h.answer(null);
		expect(h.commit).not.toHaveBeenCalled();
		h.pick(point());
		expect(h.other).toContainEqual({ at: '/points/1', text: '나', size: 45 });
	});
});
