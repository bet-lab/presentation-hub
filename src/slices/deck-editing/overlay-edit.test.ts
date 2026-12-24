// 덧씌운 값의 편집: 비율, 요소 값, 내용을 따라가는 값.
import { describe, expect, it } from 'vitest';
import {
	applyEdit, formatDeck, type DeckJson, type EditJson, type SceneMetaJson, type SegmentJson
} from './index.ts';

const scene: SceneMetaJson = {
	id: 'board', name: '보드', version: 1, kind: 'continuous', continuable: true,
	fields: { title: { kind: 'text', label: '제목', description: null } },
	anchors: [], beats: [1], beatDur: 700, variantOf: null
};
const scenes = { scenes: [scene] };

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
