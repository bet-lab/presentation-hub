// @vitest-environment jsdom
// 편집기가 내용을 고치며 다시 적은 값이 무대에서 같은 요소에 걸리는지 본다.
import { describe, expect, it } from 'vitest';
import { applyEdit, type DeckJson, type JsonObject, type SceneMetaJson } from '../../src/slices/deck-editing/index.ts';
import type { ItemShift } from '../../src/slices/deck-editing/edit.client.ts';
import type { AdjustJson } from '../../src/slices/deck-editing/format.wire.ts';
import { readAdjust } from '../../src/slices/stage/deck-plan.wire.ts';
import { createFinder, readScreen } from '../../src/slices/stage/overlay-find.client.ts';
import { InvalidValue, SceneProps } from '../../src/slices/stage/scene-input.values.ts';

const text = { kind: 'text', label: '글', description: null } as const;
const meta: SceneMetaJson = {
	id: 'two', name: '두 안', version: 1, kind: 'continuous', continuable: true,
	fields: {
		left: text, right: text, title: text, points: { kind: 'list', description: null, item: text },
		values: { kind: 'list', description: null, item: { kind: 'number', label: '값', description: null, unit: null, min: null, max: null, step: null } }
	},
	anchors: [], beats: [1], beatDur: 700, variantOf: null
};
const sides = { left: '같은 설명', right: '같은 설명', values: [60, 35], title: '결론', points: ['가', '결론', '나'] };
type Content = typeof sides;
type Edit = Partial<Content> & { shift?: ItemShift };

/** 내용을 차례로 고친 뒤, 처음에 요소 하나에 적은 값이 걸리는 요소의 id */
function hits(draw: (props: Content) => string, place: AdjustJson, ...edits: Edit[]): string[] {
	let props = sides;
	let deck: DeckJson = {
		id: 'deck', v: 1, title: '덱', canvas: { w: 1280, h: 720 }, theme: 'day',
		segments: [{ id: 'a', scene: 'two', sceneVersion: 1, seed: 1, props, beats: [{ at: 1 }], adjust: [place] }]
	};
	for (const { shift, ...edit } of edits) {
		props = { ...props, ...edit };
		const next: JsonObject = props;
		const list = shift && { at: '/points', ...shift };
		const result = applyEdit(deck, { kind: 'setProps', id: 'a', props: next, ...(list && { list }) }, { scenes: [meta] });
		if (!result.ok) throw new Error(JSON.stringify(result));
		deck = result.deck;
	}
	const root = document.createElement('div');
	root.innerHTML = draw(props);
	const adjust = readAdjust(deck.segments[0]?.adjust);
	const content = SceneProps.parse(props);
	if (adjust instanceof InvalidValue || content instanceof InvalidValue) throw new Error('시험의 값이 틀렸다');
	return createFinder(adjust, content)(readScreen(root)).flatMap((found) => found.map(({ element }) => element.id));
}

describe('같은 글이 두 칸에 있을 때 자식 차례로 적은 값', () => {
	const draw = ({ left, right }: Content) =>
		`<section><p id="left">${left}</p><p>결론</p></section><section><p id="right">${right}</p><p>결론</p></section>`;
	const place: AdjustJson = { at: '1/1', tag: 'p', of: 2, text: '같은 설명', size: 40 };

	it('어느 칸을 고쳐도 처음 요소에 남는다', () => {
		expect(hits(draw, place)).toEqual(['left']);
		expect(hits(draw, place, { left: '고친 설명' })).toEqual(['left']);
		expect(hits(draw, place, { right: '고친 설명' })).toEqual(['left']);
	});

	it('다른 칸과 같은 글이 되었다가 다시 갈라져도 처음 요소에 남는다', () => {
		expect(hits(draw, place, { right: '오른쪽' }, { left: '오른쪽' }, { left: '왼쪽' })).toEqual(['left']);
	});
});

it('글을 비웠다가 다시 쓰면 값이 돌아오고, 비운 동안 그 차례에 온 다른 요소에는 걸리지 않는다', () => {
	const draw = ({ left, right }: Content) => `${left && `<p id="left">${left}</p>`}<p id="right">${right}</p>`;
	const place: AdjustJson = { at: '1', tag: 'p', of: 2, text: '왼쪽', size: 40 };
	expect(hits(draw, place, { left: '왼쪽' }, { left: '' })).toEqual([]);
	expect(hits(draw, place, { left: '왼쪽' }, { left: '' }, { left: '새 글' })).toEqual(['left']);
});

it('장면이 만든 수에 적은 값은 우연히 같은 수 칸을 고쳐도 그 수에 남는다', () => {
	const draw = ({ values }: Content) => {
		const top = Math.ceil(Math.max(...values) / 20);
		return Array.from({ length: top + 1 }, (_, index) => `<span id="t${index * 20}">${index * 20}</span>`).join('');
	};
	const place: AdjustJson = { at: '4', tag: 'span', of: 4, text: '60', weight: 700 };
	expect(hits(draw, place)).toEqual(['t60']);
	expect(hits(draw, place, { values: [100, 35] })).toEqual(['t60']);
	expect(hits(draw, place, { values: [55, 35] })).toEqual(['t60']);
});

describe('목록의 항목을 옮긴 뒤 같은 글의 다른 칸을 고칠 때 자식 차례로 적은 값', () => {
	const draw = ({ title, points }: Content) =>
		`<h2 id="title">${title}</h2><ul>${points.map((point, index) => `<li id="p${index}">${point}</li>`).join('')}</ul>`;
	const place: AdjustJson = { at: '2/2', tag: 'li', of: 3, text: '결론', size: 40 };
	const moved: Edit = { points: ['가', '나', '결론'], shift: { move: [1, 2] } };
	const retitled: Edit = { title: '새 제목' };

	it.each<[string, Edit, string]>([
		['옮긴', moved, 'p2'],
		['앞에 끼운', { points: ['앞', '가', '결론', '나'], shift: { insert: 0 } }, 'p2'],
		['앞 항목을 지운', { points: ['결론', '나'], shift: { remove: 0 } }, 'p0']
	])('%s 뒤 제목만 고쳐도 그 항목에 남는다', (_, edit, id) => {
		expect(hits(draw, place, edit)).toEqual([id]);
		expect(hits(draw, place, edit, retitled)).toEqual([id]);
	});

	it('옮긴 항목의 글을 비우거나 고치면 다른 항목에 걸리지 않는다', () => {
		expect(hits(draw, place, moved, { points: ['가', '나', ''] })).toEqual([]);
		expect(hits(draw, place, moved, { points: ['가', '나', '끝'] })).toEqual([]);
	});
});
