// 덧씌운 값의 편집: 비율, 요소 값, 내용을 따라가는 값.
import { describe, expect, it } from 'vitest';
import {
	applyEdit, formatDeck, type DeckJson, type EditJson, type JsonObject, type SceneMetaJson, type SegmentJson
} from './index.ts';
import type { AdjustJson } from './format.wire.ts';
import { droppedValues } from './timeline-controls.client.ts';
import { planPaste } from './paste.client.ts';
import type { ListShift } from './edit.client.ts';

const scene: SceneMetaJson = {
	id: 'board', name: '보드', version: 1, kind: 'continuous', continuable: true,
	fields: { title: { kind: 'text', label: '제목', description: null } },
	anchors: [], beats: [1], beatDur: 700, variantOf: null
};
const text = { kind: 'text', label: '글', description: null } as const;
const list = (item: SceneMetaJson['fields'][string]) => ({ kind: 'list', description: null, item }) as const;
const number = { kind: 'number', label: '값', description: null, unit: null, min: null, max: null, step: null } as const;
const box = { kind: 'variant', label: '상자', description: null, tag: 'kind', cases: { text: { text }, image: {} } } as const;
/** 글 목록과 안에 목록을 둔 목록, 수 목록, 항목마다 갈래가 있는 목록이 있는 장면 */
const lines: SceneMetaJson = {
	...scene, id: 'lines', fields: { title: text, points: list(text), groups: list(list(text)), values: list(number), boxes: list(box) }
};
const scenes = { scenes: [scene, lines, { ...lines, id: 'lines--night' }] };

const segment = (id: string, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'board', sceneVersion: 1, seed: 1, props: { title: '제목' }, beats: [{ at: 1 }], ...more });
const deckOf = (segments: SegmentJson[], h: 720 | 800 = 720): DeckJson =>
	({ id: 'deck', v: 1, title: '덱', canvas: { w: 1280, h }, theme: 'day', segments });

const isSuccess = <T extends { ok: boolean }>(value: T): value is T & { ok: true } => value.ok;
const apply = (deck: DeckJson, ...ops: EditJson[]): DeckJson => ops.reduce((now, op) => {
	const result = applyEdit(now, op, scenes);
	if (!isSuccess(result)) throw new Error(JSON.stringify(result));
	const back = applyEdit(result.deck, result.inverse, scenes);
	if (!isSuccess(back)) throw new Error(JSON.stringify(back));
	expect(formatDeck(back.deck), `${op.kind} 되돌리기`).toBe(formatDeck(now));
	return result.deck;
}, deck);
/** 거절은 오류를 알리고 받은 덱을 고치지 않는다 */
const refuse = (deck: DeckJson, op: EditJson) => {
	const before = structuredClone(deck);
	const result = applyEdit(deck, op, scenes);
	expect(deck).toStrictEqual(before);
	if (isSuccess(result)) throw new Error('받지 않을 편집을 받았다');
	return result.errors.map(({ rule }) => rule);
};

const wide = { w: 1280, h: 720 } as const;
const tall = { w: 1280, h: 800 } as const;
const canvases = (deck: DeckJson) => deck.segments.map(({ canvas }) => canvas);

describe('덱의 비율', () => {
	it('다른 비율로 바꾸면 구간마다 만든 비율을 적고, 처음 비율로 돌아오면 처음 바이트가 된다', () => {
		const deck = deckOf([segment('a'), segment('b')]);
		const changed = apply(deck, { kind: 'setCanvas', canvas: tall, redraw: ['b'] });
		expect(changed.canvas).toEqual(tall);
		expect(canvases(changed)).toEqual([wide, { ...wide, fit: 'redraw' }]);
		expect(formatDeck(apply(changed, { kind: 'setCanvas', canvas: wide, redraw: [] }))).toBe(formatDeck(deck));
	});

	it('이어진 구간은 하나만 다시 그리기로 골라도 함께 바뀐다', () => {
		const deck = deckOf([segment('a', { part: 'pair' }), segment('b', { part: 'pair' }), segment('c')]);
		expect(canvases(apply(deck, { kind: 'setCanvas', canvas: tall, redraw: ['b'] })))
			.toEqual([{ ...wide, fit: 'redraw' }, { ...wide, fit: 'redraw' }, wide]);
	});

	it('다른 비율에서 만든 구간이 섞여 있어도 구간마다 만든 비율이 남는다', () => {
		const deck = deckOf([segment('old', { canvas: wide }), segment('new')], 800);
		const changed = apply(deck, { kind: 'setCanvas', canvas: wide, redraw: [] });
		expect(canvases(changed)).toEqual([undefined, tall]);
		expect(formatDeck(apply(changed, { kind: 'setCanvas', canvas: tall, redraw: [] }))).toBe(formatDeck(deck));
	});

	it('없거나 겹친 구간과 모르는 비율은 거절한다', () => {
		const deck = deckOf([segment('a')]);
		expect(refuse(deck, { kind: 'setCanvas', canvas: tall, redraw: ['gone'] })).toEqual(['segment-not-found']);
		expect(refuse(deck, { kind: 'setCanvas', canvas: tall, redraw: ['a', 'a'] })).toEqual(['repeated-segment']);
		expect(refuse(deck, { kind: 'setCanvas', canvas: JSON.parse('{"w":1280,"h":900}'), redraw: [] })).toEqual(['edit-shape']);
	});
});

describe('구간의 맞춤', () => {
	const deck = deckOf([
		segment('a', { part: 'pair', canvas: wide }), segment('b', { part: 'pair', canvas: wide }),
		segment('c', { canvas: { ...wide, fit: 'redraw' } }), segment('d')
	], 800);

	it('고른 구간과 이어진 구간의 맞춤만 바꾼다', () => {
		const changed = apply(deck, { kind: 'setFit', keep: ['c'], redraw: ['a'] });
		expect(canvases(changed)).toEqual([{ ...wide, fit: 'redraw' }, { ...wide, fit: 'redraw' }, wide, undefined]);
	});

	it('없는 구간, 겹친 구간, 만든 비율이 덱과 같은 구간, 두 쪽에 나뉜 이어진 구간은 거절한다', () => {
		expect(refuse(deck, { kind: 'setFit', keep: [], redraw: ['gone'] })).toEqual(['segment-not-found']);
		expect(refuse(deck, { kind: 'setFit', keep: ['c'], redraw: ['c'] })).toEqual(['repeated-segment']);
		expect(refuse(deck, { kind: 'setFit', keep: [], redraw: ['d'] })).toEqual(['no-canvas']);
		expect(refuse(deck, { kind: 'setFit', keep: ['a'], redraw: ['b'] })).toEqual(['mixed-fit']);
	});
});

describe('덱 전체 글자', () => {
	it('적고 지우며, 지우면 열쇠도 없다', () => {
		const deck = deckOf([segment('a')]);
		const changed = apply(deck, { kind: 'setDeck', type: { scale: 1.1, body: { font: 'sans' } } });
		expect(changed.type).toEqual({ scale: 1.1, body: { font: 'sans' } });
		expect(formatDeck(apply(changed, { kind: 'setDeck', type: null }))).toBe(formatDeck(deck));
		expect(refuse(deck, { kind: 'setDeck', type: {} })).toHaveLength(1);
	});
});

const content = (more: JsonObject = {}): JsonObject =>
	({ title: '제목', points: ['A', 'B', 'C'], groups: [['가', '나'], ['다', '라']], values: [], boxes: [], ...more });
const lined = (id: string, more: Partial<SegmentJson> = {}): SegmentJson => segment(id, { scene: 'lines', props: content(), ...more });
const adjusts = (deck: DeckJson) => deck.segments.map(({ adjust }) => adjust);
/** 그 값만 있는 구간의 내용을 바꾼 뒤 남은 값. 되돌리기는 apply 가 본다 */
const follow = (adjust: AdjustJson[], after: JsonObject, shift?: ListShift, before: JsonObject = {}) =>
	apply(deckOf([lined('a', { props: content(before), adjust })]), {
		kind: 'setProps', id: 'a', props: content({ ...before, ...after }), ...(shift ? { list: shift } : {})
	}).segments[0]?.adjust;
const points = '/points';
const onB = (at: string): AdjustJson => ({ at, text: 'B', size: 40 });

describe('요소 값의 목록', () => {
	it('이어진 구간에 함께 적고, 빈 목록과 null 은 열쇠를 지운다', () => {
		const deck = deckOf([lined('a', { part: 'pair' }), lined('b', { part: 'pair' }), lined('c')]);
		const adjust: AdjustJson[] = [{ at: '/title', size: 40 }];
		const changed = apply(deck, { kind: 'setAdjust', id: 'b', adjust });
		expect(adjusts(changed)).toEqual([adjust, adjust, undefined]);
		for (const empty of [[], null]) {
			expect(formatDeck(apply(changed, { kind: 'setAdjust', id: 'a', adjust: empty }))).toBe(formatDeck(deck));
		}
		expect(refuse(deck, { kind: 'setAdjust', id: 'c', adjust: [{ at: '/title' }] })).toHaveLength(1);
		expect(refuse(deck, { kind: 'setAdjust', id: 'gone', adjust })).toEqual(['segment-not-found']);
	});
});

describe('목록의 항목을 따라가기', () => {
	const cases: [string, string[], ListShift, string | null][] = [
		['두 줄을 넣으면 두 칸 뒤로', ['A', 'X', 'Y', 'B', 'C'], { at: points, insert: 1, count: 2 }, '/points/3'],
		['앞에 끼우면 뒤로', ['X', 'A', 'B', 'C'], { at: points, insert: 0 }, '/points/2'],
		['뒤에 끼우면 그대로', ['A', 'B', 'X', 'C'], { at: points, insert: 2 }, '/points/1'],
		['앞을 지우면 앞으로', ['B', 'C'], { at: points, remove: 0 }, '/points/0'],
		['그 항목을 지우면 없어짐', ['A', 'C'], { at: points, remove: 1 }, null],
		['앞뒤를 함께 지우면 앞으로', ['B'], { at: points, remove: [0, 2] }, '/points/0'],
		['그 항목까지 여럿을 지우면 없어짐', ['C'], { at: points, remove: [0, 1] }, null],
		['앞으로 옮기면 앞으로', ['B', 'A', 'C'], { at: points, move: [1, 0] }, '/points/0'],
		['앞의 것을 맨 뒤로 옮기면 앞으로', ['B', 'C', 'A'], { at: points, move: [0, 2] }, '/points/0'],
		['뒤의 것을 맨 앞으로 옮기면 뒤로', ['C', 'A', 'B'], { at: points, move: [2, 0] }, '/points/2']
	];
	for (const [name, after, shift, at] of cases) {
		it(name, () => {
			const whole: AdjustJson = { at: points, weight: 700 };
			expect(follow([onB('/points/1'), whole], { points: after }, shift)).toEqual([...(at ? [onB(at)] : []), whole]);
			// 글을 적지 않은 항목은 번호로 따라간다
			expect(follow([{ at: '/points/1', size: 40 }], { points: after }, shift)).toEqual(at ? [{ at, size: 40 }] : undefined);
		});
	}

	it('글 맨 앞에 붙이면 원래 글이 이어지는 줄에 서식도 남는다', () => {
		const cells = { rows: [['봄'], ['여름'], ['가을']], table: false };
		const plan = planPaste(content(), ['points', 1], text, cells, { before: '', after: 'B' });
		if (typeof plan === 'string') throw new Error(plan);
		expect(plan.props.points).toEqual(['A', '봄', '여름', '가을B', 'C']);
		expect(follow([onB('/points/1')], plan.props, plan.list)).toEqual([{ at: '/points/3', text: '가을B', size: 40 }]);
	});

	it('지운 자리에 들어온 항목은 지운 항목의 값을 받지 않는다', () => {
		expect(follow([onB('/points/1'), { at: '/points/2', text: 'C', weight: 300 }], { points: ['A', 'C'] }, { at: points, remove: 1 }))
			.toEqual([{ at: '/points/1', text: 'C', weight: 300 }]);
	});

	it('항목의 글을 고치면 적어 둔 글도 새 글이고, 비우면 글을 뺀다', () => {
		expect(follow([onB('/points/1')], { points: ['A', '새  글', 'C'] })).toEqual([{ at: '/points/1', text: '새 글', size: 40 }]);
		expect(follow([onB('/points/1')], { points: ['A', ' ', 'C'] })).toEqual([{ at: '/points/1', size: 40 }]);
		const long = '긴'.repeat(90);
		expect(follow([onB('/points/1')], { points: ['A', long, 'C'] })).toEqual([{ at: '/points/1', text: '긴'.repeat(80), size: 40 }]);
	});

	it('여럿을 뺀 번호가 차례에 맞지 않거나 줄어든 수와 다르면 받지 않는다', () => {
		const row = lined('a', { adjust: [onB('/points/1')] });
		for (const [remove, rule] of [[[1, 0], 'edit-shape'], [[0, 0], 'edit-shape'], [[], 'edit-shape'], [[0], 'list-mismatch'], [[0, 9], 'list-mismatch']] as const) {
			expect(refuse(deckOf([row]), { kind: 'setProps', id: 'a', props: content({ points: ['C'] }), list: { at: points, remove } }), String(remove)).toEqual([rule]);
		}
	});

	it('번호가 낡았어도 글이 있는 항목을 따라간다', () => {
		expect(follow([onB('/points/0')], { points: ['C', 'B'] }, { at: points, remove: 0 }, { points: ['A', 'C', 'B'] })).toEqual([onB('/points/1')]);
		expect(follow([onB('/points/0')], { points: ['A', 'C'] }, { at: points, remove: 2 }, { points: ['A', 'C', 'B'] })).toBeUndefined();
	});

	it('같은 글이 둘이면 번호로 가리고, 가릴 수 없는 값은 적힌 그대로 둔다', () => {
		const twins = { points: ['B', 'A', 'B'] };
		expect(follow([onB('/points/0')], { points: ['B', 'A'] }, { at: points, remove: 2 }, twins)).toEqual([onB('/points/0')]);
		expect(follow([onB('/points/0')], { points: ['A', 'B'] }, { at: points, remove: 0 }, twins)).toBeUndefined();
		expect(follow([onB('/points/1')], { points: ['A', 'B'] }, { at: points, remove: 0 }, twins)).toEqual([onB('/points/1')]);
	});

	it('가릴 수 없던 값이 따라온 항목과 겹치면 따라온 값만 남긴다', () => {
		const stale: AdjustJson = { at: '/points/0', text: 'B', weight: 900 };
		expect(follow([onB('/points/1'), stale], { points: ['B', 'B'] }, { at: points, remove: 0 }, { points: ['A', 'B', 'B'] })).toEqual([onB('/points/0')]);
	});

	it('항목의 갈래가 바뀌어 없는 칸을 가리키는 값도 항목을 따라 옮기고 항목과 함께 지운다', () => {
		const gone: AdjustJson = { at: '/boxes/0/text', size: 40 };
		const image: JsonObject = { kind: 'image' };
		const words: JsonObject = { kind: 'text', text: 'B' };
		const before = { boxes: [image, words] };
		expect(follow([gone], { boxes: [words, image] }, { at: '/boxes', move: [0, 1] }, before)).toEqual([{ at: '/boxes/1/text', size: 40 }]);
		expect(follow([gone], { boxes: [words] }, { at: '/boxes', remove: 0 }, before)).toBeUndefined();
		expect(follow([gone], { boxes: [words, image, words] }, { at: '/boxes', insert: 0 }, before)).toEqual([{ at: '/boxes/1/text', size: 40 }]);
	});

	it('목록 안의 목록도 바깥 번호와 안쪽 번호를 저마다 따라간다', () => {
		const inner: AdjustJson = { at: '/groups/1/0', text: '다', size: 30 };
		expect(follow([inner], { groups: [['다', '라']] }, { at: '/groups', remove: 0 })).toEqual([{ ...inner, at: '/groups/0/0' }]);
		expect(follow([inner], { groups: [['다', '라']] }, { at: '/groups', remove: 1 }, { groups: [['다', '라'], ['다', '라']] })).toBeUndefined();
		expect(follow([inner], { groups: [['가', '나'], ['라', '다']] }, { at: '/groups/1', move: [0, 1] })).toEqual([{ ...inner, at: '/groups/1/1' }]);
		expect(follow([inner], { groups: [['나'], ['다', '라']] }, { at: '/groups/0', remove: 0 })).toEqual([inner]);
	});

	it('항목 수와 맞지 않는 변경은 거절하고, 무엇을 뺐는지 듣지 못한 목록의 값은 그대로 둔다', () => {
		const deck = deckOf([lined('a', { adjust: [onB('/points/1')] })]);
		for (const shift of [{ insert: 0 }, { remove: 3 }, { move: [0, 1] }] satisfies ({ insert: number } | { remove: number } | { move: [number, number] })[]) {
			expect(refuse(deck, { kind: 'setProps', id: 'a', props: content({ points: ['A', 'C'] }), list: { at: points, ...shift } })).toEqual(['list-mismatch']);
		}
		expect(refuse(deck, { kind: 'setProps', id: 'a', props: content(), list: JSON.parse('{"at":"points","insert":0}') })).toEqual(['edit-shape']);
		expect(follow([onB('/points/1')], { points: ['A', 'C'] })).toEqual([onB('/points/1')]);
	});
});

describe('글을 따라가기', () => {
	it('여러 줄 글의 한 줄을 적어 두었으면 같은 차례의 줄이고, 그 줄이 없으면 글을 뺀다', () => {
		const before = { points: ['A', '첫 줄\n둘째 줄'] };
		const adjust: AdjustJson[] = [{ at: '/points/1', text: '둘째 줄', size: 40 }];
		expect(follow(adjust, { points: ['A', '첫 줄\n고친 줄'] }, undefined, before)).toEqual([{ at: '/points/1', text: '고친 줄', size: 40 }]);
		expect(follow(adjust, { points: ['A', '한 줄'] }, undefined, before)).toEqual([{ at: '/points/1', size: 40 }]);
	});

	it('한 글의 두 줄에 적은 값이 같은 글이 되면 하나로 합치고 뒤의 값이 이긴다', () => {
		expect(follow([{ at: '/title', text: '가', size: 40, weight: 700 }, { at: '/title', text: '나', size: 50 }],
			{ title: '다\n다' }, undefined, { title: '가\n나' })).toEqual([{ at: '/title', text: '다', size: 50, weight: 700 }]);
	});

	it('내용에 보이지 않는 글자가 있어도 적어 둔 글의 항목을 알아보고, 새 글에서는 그 글자를 뺀다', () => {
		const before = { points: ['A', '데이터\u00AD센터', 'C'] };
		const items: AdjustJson[] = [
			{ at: '/points/1', text: '데이터센터', size: 40 },
			{ at: '1/2', text: '데이터센터', tag: 'p', of: 3, size: 20 }
		];
		for (const item of items) {
			expect(follow([item], { points: ['A', '고친\u200B 글', 'C'] }, undefined, before)).toEqual([{ ...item, text: '고친 글' }]);
			expect(follow([item], { points: ['A', 'C'] }, { at: points, remove: 1 }, before)).toBeUndefined();
		}
	});

	it('자식 차례의 글이 한 칸에만 있으면 그 칸을 따라간다: 고친 글을 적고, 옮겨졌으면 형제 수를 빼고, 지웠으면 값도 지운다', () => {
		const order: AdjustJson = { at: '1/2', text: 'B', tag: 'p', of: 3, size: 20 };
		const found: AdjustJson = { at: '1/2', text: 'B', tag: 'p', size: 20 };
		const moves: [string[], ListShift][] = [
			[['A', 'C', 'B'], { at: points, move: [1, 2] }], [['D', 'A', 'B', 'C'], { at: points, insert: 0 }], [['B', 'C'], { at: points, remove: 0 }]
		];
		for (const [next, list] of moves) {
			expect(follow([order], { points: next }, list)).toEqual([found]);
			// 이어 다른 칸의 글을 고쳐도 글을 둔다
			expect(follow([found], { title: '새 제목', points: next }, undefined, { points: next })).toEqual([found]);
		}
		expect(follow([order], { points: ['A', 'B'] }, { at: points, remove: 2 })).toEqual([order]);
		expect(follow([order], { points: ['A', 'C'] }, { at: points, remove: 1 })).toBeUndefined();
		// 듣지 못한 변경은 어디로 갔는지 알 수 없다. 옛 글로 찾게 하고, 그 글이 남아 있지 않으면 잃은 값이다
		expect(follow([order], { points: ['A', 'C', 'B'] })).toEqual([found]);
		expect(follow([order], { points: ['A', 'C'] })).toEqual([{ ...order, of: 0 }]);
		// 옮기며 글도 함께 고쳤다
		expect(follow([order], { points: ['A', 'C', 'N'] }, { at: points, move: [1, 2] })).toEqual([{ ...found, text: 'N' }]);
		// 제자리에서 고치면 새 글이고, 비우면 글을 뺀다. 새 글이 다른 칸의 글과 같아도 그 요소의 글이다
		expect(follow([order], { points: ['A', '**새** 글', 'C'] })).toEqual([{ ...order, text: '새 글' }]);
		expect(follow([order], { points: ['A', 'C', 'C'] })).toEqual([{ ...order, text: 'C' }]);
		expect(follow([order], { points: ['A', '', 'C'] })).toEqual([{ at: '1/2', tag: 'p', of: 3, size: 20 }]);
		expect(follow([order], { title: '새 제목' })).toEqual([order]);
	});

	it('같은 글이 여러 칸에 있으면 그 칸들이 제자리에 있을 때만 따라가고, 하나라도 옮기거나 지우면 잃은 값이다', () => {
		const order: AdjustJson = { at: '1/2', text: 'B', tag: 'p', of: 3, size: 20 };
		const lost: AdjustJson = { ...order, of: 0 };
		const same = { title: '**B**' };
		const shifts: [string[], ListShift | undefined][] = [
			[['A', 'C', 'B'], { at: points, move: [1, 2] }], [['D', 'A', 'B', 'C'], { at: points, insert: 0 }],
			[['A', 'C'], { at: points, remove: 1 }], [['A', 'C', 'B'], undefined], [['A', 'B'], undefined]
		];
		for (const [next, list] of shifts) expect(follow([order], { points: next }, list, same), JSON.stringify(list)).toEqual([lost]);
		// 그 칸들과 상관없는 편집이거나, 모두 같은 새 글이 되었다
		expect(follow([order], { points: ['A', 'B'] }, { at: points, remove: 2 }, same)).toEqual([order]);
		expect(follow([order], { points: ['Z', 'B', 'C'] }, undefined, same)).toEqual([order]);
		expect(follow([order], { title: 'N', points: ['A', 'N', 'C'] }, undefined, same)).toEqual([{ ...order, text: 'N' }]);
		// 일부의 글만 달라졌으면 글을 빼고 차례와 형제 수로 찾게 한다
		const placed: AdjustJson = { at: '1/2', tag: 'p', of: 3, size: 20 };
		expect(follow([order], { points: ['A', '새 글', 'C'] }, undefined, same)).toEqual([placed]);
		expect(follow([order], { title: '새 제목' }, undefined, same)).toEqual([placed]);
		expect(follow([order], { title: '', points: ['A', '', 'C'] }, undefined, same)).toEqual([placed]);
	});

	it('차례만으로 가릴 수 없는 값은 글을 빼지 않고 잃은 값으로 둔다', () => {
		const order: AdjustJson = { at: '1/2', text: 'B', tag: 'p', of: 2, size: 20 };
		// 형제 수를 적지 않았거나, 멈춤점마다 다른 요소가 같은 차례에 선다
		const open: AdjustJson = { at: '1/2', text: 'B', tag: 'p', size: 20 };
		expect(follow([open], { points: ['A', '', 'C'] })).toEqual([{ ...open, of: 0 }]);
		const other: AdjustJson = { ...order, text: 'X', weight: 700 };
		expect(follow([order, other], { points: ['A', '', 'C'] })).toEqual([{ ...order, of: 0 }, other]);
		// 글을 뺀 값은 글 칸의 자리나 줄의 수가 달라지면 그 차례에 다른 글이 선다. 묶음은 글로 찾지 않아 그대로다
		const placed: AdjustJson = { at: '1/2', tag: 'p', of: 2, size: 20 };
		const group: AdjustJson = { at: '1', tag: 'ul', of: 1, width: 400 };
		expect(follow([placed, group], { points: ['B', 'C'] }, { at: points, remove: 0 })).toEqual([{ ...placed, of: 0 }, group]);
		expect(follow([placed, group], { points: ['A', 'B\nN', 'C'] })).toEqual([{ ...placed, of: 0 }, group]);
		expect(follow([placed, group], { points: ['A', 'N', 'C'] })).toEqual([placed, group]);
		// 같은 차례에 선 두 요소의 글이 같아지면 글이 바뀐 쪽을 잃는다
		const twin: AdjustJson = { ...order, text: 'C', weight: 700 };
		expect(follow([order, twin], { points: ['A', 'C', 'C'] })).toEqual([{ ...order, of: 0 }, twin]);
	});

	it('잃은 값은 뒤의 편집에서도 그대로고, 같은 요소에 다시 적으면 새 값이 대신한다', () => {
		const lost: AdjustJson = { at: '1/2', text: 'B', tag: 'p', of: 0, size: 20, weight: 700 };
		expect(follow([lost], { points: ['A', '새 글', 'C'] })).toEqual([lost]);
		expect(follow([lost], { points: ['A', 'C'] }, { at: points, remove: 1 })).toEqual([lost]);
		const place = { at: '1/2', text: 'B', tag: 'p', of: 3 };
		const spread = (values: { size: number } | null) => adjusts(apply(
			deckOf([lined('a', { part: 'pair', adjust: [lost] }), lined('b', { part: 'pair', adjust: [lost] }), lined('c', { adjust: [lost] })]),
			{ kind: 'spreadAdjust', id: 'a', ids: ['b', 'c'], items: [{ place, values }] }
		));
		// 이어진 구간은 자리를 그대로 적고, 다른 구간은 글과 형제 수를 빼고 적는다. 잃은 값의 굵기는 이 요소의 값이 아니다
		const own = [{ ...place, size: 44 }];
		expect(spread({ size: 44 })).toEqual([own, own, [lost, { at: '1/2', tag: 'p', size: 44 }]]);
		expect(spread(null)).toEqual([[lost], [lost], [lost]]);
	});

	it('장면이 번호를 붙여 그린 글은 그 안의 옛 글만 바꾼다', () => {
		const order: AdjustJson = { at: '1/2', text: '2. B', tag: 'li', of: 3, size: 20 };
		expect(follow([order], { points: ['A', '새 글', 'C'] })).toEqual([{ ...order, text: '2. 새 글' }]);
		expect(follow([order], { points: ['A', 'C'] }, { at: points, remove: 1 })).toBeUndefined();
		expect(follow([order], { points: ['A', 'B'] }, { at: points, remove: 0 }, { points: ['A', 'B', 'B'] })).toEqual([{ ...order, of: 0 }]);
	});

	it('자식 차례의 글이 수 칸의 수와 우연히 같으면 그 수를 고쳐도 그대로다', () => {
		const tick: AdjustJson = { at: '1/4', text: '60', tag: 'span', of: 5, weight: 700 };
		expect(follow([tick], { values: [100, 35] }, undefined, { values: [60, 35] })).toEqual([tick]);
		expect(follow([tick], { values: [100, 35], title: '70' }, undefined, { values: [60, 35], title: '60' })).toEqual([{ ...tick, text: '70' }]);
	});

	it('이어진 구간의 값도 함께 따라간다', () => {
		const deck = deckOf([
			lined('a', { part: 'pair', adjust: [onB('/points/1')] }), lined('b', { part: 'pair', adjust: [onB('/points/1')] })
		]);
		expect(adjusts(apply(deck, { kind: 'setProps', id: 'a', props: content({ points: ['B', 'C'] }), list: { at: points, remove: 0 } })))
			.toEqual([[onB('/points/0')], [onB('/points/0')]]);
	});
});

describe('같은 장면에 퍼뜨리기', () => {
	const values = { size: 44 };
	const spread = (deck: DeckJson, ids: string[], place: AdjustJson, next: Omit<AdjustJson, 'at'> | null = values) =>
		adjusts(apply(deck, { kind: 'spreadAdjust', id: 'a', ids, items: [{ place, values: next }] }));

	it('목록의 항목은 받는 구간의 글을 적고, 그 항목이 없는 구간은 건너뛴다', () => {
		const deck = deckOf([
			lined('a'), lined('b', { props: content({ points: ['X', 'Y'] }) }), lined('c', { props: content({ points: ['X'] }) }), lined('d')
		]);
		expect(spread(deck, ['b', 'c'], { at: '/points/1', text: 'B' })).toEqual([undefined, [{ at: '/points/1', text: 'Y', size: 44 }], undefined, undefined]);
	});

	it('받는 구간에서는 그 요소의 값만 바꾸거나 지운다', () => {
		const others: AdjustJson[] = [{ at: '/title', size: 60 }, { at: points, weight: 300 }, { at: '/points/0', text: 'X', move: [1, 2] }];
		const deck = deckOf([
			lined('a'), lined('b', { props: content({ points: ['X', 'Y'] }), adjust: [...others, { at: '/points/1', text: 'Y', weight: 700 }] })
		]);
		const place = { at: '/points/1', text: 'B' };
		expect(spread(deck, ['b'], place)[1]).toEqual([...others, { at: '/points/1', text: 'Y', size: 44 }]);
		expect(spread(deck, ['b'], place, null)[1]).toEqual(others);
		expect(spread(deck, ['b'], { at: '/points/2', text: 'C' }, null)[1]).toEqual(deck.segments[1]?.adjust);
	});

	it('여러 줄 글의 한 줄은 받는 글의 같은 줄이고, 목록 밖의 칸은 자리를 그대로 쓴다', () => {
		const deck = deckOf([
			lined('a', { props: content({ points: ['첫 줄\n둘째 줄'] }) }), lined('b', { props: content({ points: ['하나\n둘'] }) })
		]);
		expect(spread(deck, ['b'], { at: '/points/0', text: '둘째 줄' })[1]).toEqual([{ at: '/points/0', text: '둘', size: 44 }]);
		expect(spread(deck, ['b'], { at: '/title' })[1]).toEqual([{ at: '/title', size: 44 }]);
	});

	it('자식 차례는 글과 형제 수를 빼고 적으며, 같은 차례의 다른 요소 값은 남긴다', () => {
		const place = { at: '1/2', text: 'B', tag: 'p', of: 3 };
		const open = { at: '1/2', tag: 'p', size: 44 };
		const two: AdjustJson[] = [{ ...place, text: 'X', weight: 700 }, { ...place, text: 'Y', weight: 300 }];
		const deck = deckOf([
			lined('a', { adjust: [{ ...place, size: 44 }] }), lined('b'), lined('c', { adjust: [{ ...place, text: 'X', weight: 700 }] }), lined('d', { adjust: two })
		]);
		const changed = apply(deck, { kind: 'spreadAdjust', id: 'a', ids: ['b', 'c', 'd'], items: [{ place, values }] });
		expect(adjusts(changed)).toEqual([deck.segments[0]?.adjust, [open], [open], [...two, open]]);
		expect(adjusts(apply(changed, { kind: 'spreadAdjust', id: 'a', ids: ['b', 'c', 'd'], items: [{ place, values: null }] })))
			.toEqual([deck.segments[0]?.adjust, undefined, undefined, two]);
		// 같은 차례라도 태그가 다르면 다른 요소다
		const heading: AdjustJson[] = [{ at: '1/2', tag: 'h2', size: 60 }];
		const other = deckOf([lined('a'), lined('b', { adjust: heading })]);
		expect(spread(other, ['b'], place, null)[1]).toEqual(heading);
		expect(spread(other, ['b'], place)[1]).toEqual([open]);
	});

	it('같은 차례에 적은 값이라도 저마다 다른 칸의 글이면 다른 요소로 보고 남긴다', () => {
		const place = { at: '1/2', text: 'B', tag: 'p', of: 3 };
		const open = { at: '1/2', tag: 'p', size: 44 };
		// 멈춤점마다 다른 요소가 같은 차례에 선 이어진 구간. C 는 B 와 다른 요소다
		const other: AdjustJson[] = [{ ...place, text: 'C', weight: 700 }];
		const pair = deckOf([lined('a', { part: 'pair', adjust: other }), lined('b', { part: 'pair', adjust: other })]);
		expect(spread(pair, ['b'], place, null)).toEqual([other, other]);
		expect(spread(pair, ['b'], place)).toEqual([[...other, { ...place, size: 44 }], [...other, { ...place, size: 44 }]]);
		// 받는 구간에서 항목이 옮겨져 적힌 차례가 낡았다. 값은 글을 따라 셋째 항목에 걸린다
		const moved: AdjustJson[] = [{ ...place, text: 'X', weight: 700 }];
		const stale = deckOf([lined('a'), lined('b', { props: content({ points: ['새것', 'W', 'X'] }), adjust: moved })]);
		expect(spread(stale, ['b'], place)[1]).toEqual([...moved, open]);
		expect(spread(stale, ['b'], place, null)[1]).toEqual(moved);
		// 같은 칸의 글이면 그 요소다
		const same = deckOf([lined('a'), lined('b', { props: content({ points: ['W', 'X', 'Y'] }), adjust: moved })]);
		expect(spread(same, ['b'], place)[1]).toEqual([open]);
		expect(spread(same, ['b'], place, null)[1]).toBeUndefined();
	});

	it('글이 없는 요소는 원본의 빈 글 칸을 제 자리로 보지 않는다', () => {
		const place = { at: '1/2', tag: 'p', of: 3 };
		const deck = deckOf([lined('a', { props: content({ title: '' }) }), lined('b', { adjust: [{ ...place, text: 'B', weight: 700 }] })]);
		expect(spread(deck, ['b'], place)[1]).toEqual([{ at: '1/2', tag: 'p', size: 44 }]);
		expect(spread(deck, ['b'], place, null)[1]).toBeUndefined();
	});

	it('여러 요소의 값을 한 번에 적고, 되돌리기 한 번에 모두 걷는다', () => {
		const deck = deckOf([
			lined('a', { part: 'own' }), lined('b', { props: content({ points: ['X', 'Y'] }), adjust: [{ at: points, size: 64 }, { at: '/title', size: 60 }] }), lined('c', { part: 'own' })
		]);
		const op: EditJson = { kind: 'spreadAdjust', id: 'a', ids: ['b', 'c'], items: [
			{ place: { at: points }, values }, { place: { at: '/points/1', text: 'B' }, values: { move: [3, 4] } }
		] };
		const own = [{ at: points, size: 44 }, { at: '/points/1', text: 'B', move: [3, 4] }];
		expect(adjusts(apply(deck, op))).toEqual([own, [{ at: points, size: 44 }, { at: '/title', size: 60 }, { at: '/points/1', text: 'Y', move: [3, 4] }], own]);
	});

	it('이어진 구간에는 하나만 골라도 함께 적는다', () => {
		const deck = deckOf([lined('a', { part: 'own' }), lined('b', { part: 'pair' }), lined('c', { part: 'pair' }), lined('d', { part: 'own' })]);
		const place = { at: '/points/1', text: 'B' };
		const row = [{ ...place, size: 44 }];
		expect(spread(deck, ['c'], place)).toEqual([undefined, row, row, undefined]);
		expect(spread(deck, ['d'], { at: '1/2', text: 'B', tag: 'p', of: 3 })[0]).toEqual([{ at: '1/2', text: 'B', tag: 'p', of: 3, size: 44 }]);
	});

	it('장면이나 장면 판이 다른 구간, 없거나 겹친 구간, 틀린 값은 거절한다', () => {
		const deck = deckOf([lined('a'), lined('b'), segment('other'), lined('old', { scene: 'gone' })]);
		const op = (ids: string[]): EditJson => ({ kind: 'spreadAdjust', id: 'a', ids, items: [{ place: { at: '/title' }, values }] });
		expect(refuse(deck, op(['b', 'other']))).toEqual(['other-scene']);
		expect(refuse(deck, op(['old']))).toEqual(['other-scene']);
		expect(refuse(deck, op(['nope']))).toEqual(['segment-not-found']);
		expect(refuse(deck, op(['b', 'b']))).toEqual(['repeated-segment']);
		expect(refuse(deck, { kind: 'spreadAdjust', id: 'a', ids: ['b'], items: [{ place: { at: '/title' }, values: { size: 1000 } }] })).toHaveLength(1);
		expect(refuse(deck, { kind: 'spreadAdjust', id: 'a', ids: ['b'], items: [] })).toEqual(['edit-shape']);
		const older = deckOf([lined('a', { sceneVersion: 1 }), lined('b')]);
		const newer = { scenes: scenes.scenes.map((one) => ({ ...one, version: 2 })) };
		const mixed = { ...older, segments: older.segments.map((one, index) => ({ ...one, sceneVersion: index + 1 })) };
		expect(applyEdit(mixed, op(['b']), newer)).toMatchObject({ ok: false, errors: [{ rule: 'other-scene' }] });
	});
});

describe('장면 바꾸기', () => {
	it('모양을 바꾸면 링크도 내용에 있는 칸만 남기고, 되돌리면 원래 자리를 되찾는다', () => {
		const title = { at: '/title', to: { segment: 'b' } };
		const order = { at: '1/2', text: 'B', tag: 'p', of: 3, to: { segment: 'a' } };
		const deck = deckOf([lined('a', { links: [title, order, { at: '/points/9' }] }), lined('b', { links: [order] })]);
		const result = apply(deck, { kind: 'swapScene', id: 'a', scene: 'lines--night' });
		expect(result.segments.map(row => row.links)).toEqual([[title], [order]]);
		expect(droppedValues(deck, result)).toBe(2);
		expect(apply(result, { kind: 'swapScene', id: 'b', scene: 'lines--night' }).segments[1]).not.toHaveProperty('links');
	});

	it('새 장면에 있는 칸의 값만 남기고 자식 차례의 값은 뗀다', () => {
		const kept: AdjustJson[] = [{ at: '/title', size: 40 }, onB('/points/1')];
		const adjust: AdjustJson[] = [
			...kept, { at: '1/2', text: 'B', tag: 'p', of: 3, size: 20 }, { at: '/points/9', size: 9 }, { at: '/points/0', text: '없는 글', size: 9 }
		];
		const deck = deckOf([lined('a', { part: 'pair', adjust }), lined('b', { part: 'pair', adjust })]);
		expect(adjusts(apply(deck, { kind: 'swapScene', id: 'a', scene: 'lines--night' }))).toEqual([kept, kept]);
	});
});

it('값이 없는 덱에서는 어떤 편집도 덧씌운 값의 열쇠를 만들지 않는다', () => {
	const deck = deckOf([lined('a', { part: 'pair' }), lined('b', { part: 'pair' }), lined('c')]);
	const ops: EditJson[] = [
		{ kind: 'setProps', id: 'a', props: content({ points: ['B', 'C'] }), list: { at: points, remove: 0 } },
		{ kind: 'swapScene', id: 'a', scene: 'lines--night' }, { kind: 'setAdjust', id: 'a', adjust: [] },
		{ kind: 'spreadAdjust', id: 'a', ids: ['b'], items: [{ place: { at: '/title' }, values: null }] },
		{ kind: 'setDeck', theme: 'night' }, { kind: 'setNotes', id: 'c', notes: '노트' }, { kind: 'move', ids: ['c'], index: 0 }
	];
	for (const op of ops) expect(formatDeck(apply(deck, op)), op.kind).not.toMatch(/"(?:adjust|type|fit)"/);
});

describe('목록에서 요소 조정과 링크, 글 강조가 같은 항목을 따른다', () => {
	const items = ['가 15분', '나 15분', '다 15분'];
	const places = (at: string, text = '나 15분') => ({
		adjust: [{ at, text, size: 40 }], links: [{ at, text, to: { segment: 'b' } }],
		marks: [{ at, text: '15분', bold: true as const }, { at, text: '나', accent: true as const }]
	});
	const change = (props: JsonObject, after: JsonObject, at: string, list?: ListShift) =>
		apply(deckOf([lined('a', { props: content(props), ...places(at) })]), {
			kind: 'setProps', id: 'a', props: content(after), ...(list && { list })
		}).segments[0];
	const cases: [string, string[], ListShift, string | null][] = [
		['첫 항목 삭제', items.slice(1), { at: points, remove: 0 }, '/points/0'],
		['해당 항목 삭제', ['가 15분', '다 15분'], { at: points, remove: 1 }, null],
		['앞에 삽입', ['새 글', ...items], { at: points, insert: 0 }, '/points/2'],
		['둘째를 맨 앞으로 이동', ['나 15분', '가 15분', '다 15분'], { at: points, move: [1, 0] }, '/points/0']
	];
	for (const [name, after, list, at] of cases) {
		it(name, () => {
			const row = change({ points: items }, { points: after }, '/points/1', list);
			if (at) expect(row).toMatchObject(places(at));
			else for (const key of ['adjust', 'links', 'marks']) expect(row).not.toHaveProperty(key);
		});
	}

	it('중첩 목록 안팎의 이동을 따른다', () => {
		const start = { groups: [items, []] };
		expect(change(start, { groups: [items.slice(1), []] }, '/groups/0/1', { at: '/groups/0', remove: 0 }))
			.toMatchObject(places('/groups/0/0'));
		expect(change(start, { groups: [[], items] }, '/groups/0/1', { at: '/groups', move: [0, 1] }))
			.toMatchObject(places('/groups/1/1'));
	});

	it('글을 통째로 바꾸면 링크의 단서를 고치고 지운 부분의 강조도 지운다', () => {
		const row = change({ points: items }, { points: ['가 15분', '다른 글', '다 15분'] }, '/points/1');
		const { adjust, links } = places('/points/1', '다른 글');
		expect(row).toMatchObject({ adjust, links });
		expect(row).not.toHaveProperty('marks');
	});

	it('자식 차례의 링크도 조정과 같이 글과 태그를 남기고 낡은 형제 수를 뺀다', () => {
		const clue = { at: '1/2', tag: 'li', text: '나 15분', of: 3 };
		const deck = deckOf([lined('a', { props: content({ points: items }), adjust: [{ ...clue, size: 40 }], links: [clue] })]);
		const row = apply(deck, { kind: 'setProps', id: 'a', props: content({ points: items.slice(1) }), list: { at: points, remove: 0 } }).segments[0];
		expect(row?.links).toEqual([{ at: '1/2', tag: 'li', text: '나 15분' }]);
		expect(row?.adjust).toEqual([{ ...row?.links?.[0], size: 40 }]);
	});
});

it('문장 앞에 같은 수를 덧붙이면 강조한 수의 차례도 바꾸고 되돌린다', () => {
	const title = '15분 발표 뒤 15분 토론';
	const mark = { at: '/title', text: '15분', nth: 2, accent: true } as const;
	const deck = deckOf([segment('a', { props: { title }, marks: [mark] })]);
	const next = apply(deck, { kind: 'setProps', id: 'a', props: { title: '15분 전 ' + title } },
		{ kind: 'setDeck', theme: 'night', type: { title: { font: 'mono' } } });
	expect(next.segments[0].marks).toEqual([{ ...mark, nth: 3 }]);
});

it('같은 문장을 여러 줄 붙여넣어도 원래 항목과 옆 칸의 부분 강조를 섞지 않는다', () => {
	const phrase = '15분 발표 뒤 15분 토론';
	const props = content({ points: [phrase, phrase] });
	const marks = [{ at: '/points/0', text: '15분', nth: 2, bold: true }, { at: '/points/1', text: '토론', accent: true }] as const;
	const deck = deckOf([lined('a', { props, marks: [...marks] })]);
	const cells = { rows: [[phrase], ['15분 전 ']], table: false };
	const plan = planPaste(props, ['points', 0], text, cells, { before: '', after: phrase });
	if (typeof plan === 'string') throw new Error(plan);
	const [row] = apply(deck, { kind: 'setProps', id: 'a', props: plan.props, list: plan.list }).segments;
	expect(row.props.points).toEqual([phrase, '15분 전 ' + phrase, phrase]);
	expect(row.marks).toEqual([{ ...marks[0], at: '/points/1', nth: 3 }, { ...marks[1], at: '/points/2' }]);
});

it('같은 글을 공유한 버전은 각자 다른 강조로 커서에서 바꾼 숫자를 따라간다', () => {
	const props = { title: '1000' };
	const mark = { at: '/title', text: '00', nth: 2 };
	const deck = deckOf([segment('a', { props, marks: [{ ...mark, bold: true }], takes: [
		{ id: 'first', use: true, name: '사용' },
		{ ...segment('other', { props, marks: [{ ...mark, accent: true }] }), name: '다른 버전' }
	] })]);
	const [row] = apply(deck, { kind: 'setProps', id: 'a', props: { title: '10000' }, follow: { other: 'board' },
		edits: { at: '/title', steps: [{ start: 1, end: 1, insert: '0' }] } }).segments;
	expect(row.marks).toEqual([{ ...mark, nth: 3, bold: true }]);
	expect(row.takes?.[1]).toMatchObject({ props: row.props, marks: [{ ...mark, nth: 3, accent: true }] });
});

it('한 강조 가운데 여러 줄을 붙이면 커서 양쪽에 남은 원래 글만 각각 강조한다', () => {
	const props = content({ points: ['15분', '15분'] });
	const deck = deckOf([lined('a', { props, marks: [
		{ at: '/points/0', text: '15분', bold: true }, { at: '/points/1', text: '15분', accent: true }
	] })]);
	const cells = { rows: [['분'], ['사이'], ['15']], table: false };
	const plan = planPaste(props, ['points', 0], text, cells, { before: '15', after: '분' });
	if (typeof plan === 'string') throw new Error(plan);
	const [row] = apply(deck, { kind: 'setProps', id: 'a', props: plan.props, list: plan.list, edits: plan.edits }).segments;
	expect(row.props.points).toEqual(['15분', '사이', '15분', '15분']);
	expect(row.marks).toEqual([
		{ at: '/points/0', text: '15', bold: true }, { at: '/points/2', text: '분', bold: true },
		{ at: '/points/3', text: '15분', accent: true }
	]);
});
