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

/** start 의 내용을 차례로 고친 뒤, 처음에 요소 하나에 적은 값이 걸리는 요소의 id */
function hitsFrom(start: Partial<Content>, draw: (props: Content) => string, place: AdjustJson, ...edits: Edit[]): string[] {
	let props = { ...sides, ...start };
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
	// 지운 항목의 값은 함께 지워진다
	if (!deck.segments[0]?.adjust) return [];
	const adjust = readAdjust(deck.segments[0].adjust);
	const content = SceneProps.parse(props);
	if (adjust instanceof InvalidValue || content instanceof InvalidValue) throw new Error('시험의 값이 틀렸다');
	return createFinder(adjust, content)(readScreen(root)).flatMap((found) => found.map(({ element }) => element.id));
}
const hits = (draw: (props: Content) => string, place: AdjustJson, ...edits: Edit[]): string[] => hitsFrom({}, draw, place, ...edits);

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

	it('옮긴 항목의 글을 고치거나 비워도 그 항목에 남는다', () => {
		expect(hits(draw, place, moved, { points: ['가', '나', '끝'] })).toEqual(['p2']);
		expect(hits(draw, place, moved, { points: ['가', '나', ''] })).toEqual(['p2']);
	});
});

describe('한 목록에 같은 글의 항목이 여럿일 때 자식 차례로 적은 값', () => {
	const draw = ({ left, title, points }: Content) =>
		`<ol><li id="left">${left}</li></ol><h2 id="title">${title}</h2><ul>${points.map((point, index) => `<li id="p${index}">${point}</li>`).join('')}</ul>`;
	const at = (index: number, of: number): AdjustJson => ({ at: `3/${index + 1}`, tag: 'li', of, text: '결론', size: 40 });

	it('그 항목을 지우면 값도 지운다. 같은 글의 다른 항목에 옮겨붙지 않는다', () => {
		expect(hitsFrom({ points: ['결론', '나', '결론'] }, draw, at(0, 3), { points: ['나', '결론'], shift: { remove: 0 } })).toEqual([]);
		expect(hitsFrom({ points: ['결론', '결론', '나'] }, draw, at(0, 3), { points: ['결론', '나'], shift: { remove: 0 } })).toEqual([]);
	});

	it('같은 글의 다른 항목을 옮긴 뒤 그 항목을 고쳐도 남는다', () => {
		expect(hitsFrom({ points: ['결론', '나', '결론'] }, draw, at(0, 3),
			{ points: ['결론', '결론', '나'], shift: { move: [2, 1] } }, { points: ['끝', '결론', '나'] })).toEqual(['p0']);
	});

	it('앞에 끼운 항목에 같은 글을 적어도 남는다', () => {
		expect(hitsFrom({ points: ['결론', '나'] }, draw, at(0, 2),
			{ points: ['', '결론', '나'], shift: { insert: 0 } }, { points: ['결론', '결론', '나'] })).toEqual(['p1']);
	});

	it('앞 항목을 지운 뒤 그 항목을 고쳐도 남는다', () => {
		expect(hitsFrom({ points: ['가', '결론', '나', '결론'] }, draw, at(1, 4),
			{ points: ['결론', '나', '결론'], shift: { remove: 0 } }, { points: ['끝', '나', '결론'] })).toEqual(['p0']);
	});

	it('같은 글의 두 항목을 맞바꾸거나 앞 항목이 뒤로 가도 그 항목을 따라간다', () => {
		expect(hitsFrom({ points: ['결론', '결론', '나'] }, draw, at(0, 3), { points: ['결론', '결론', '나'], shift: { move: [0, 1] } })).toEqual(['p1']);
		expect(hitsFrom({ points: ['나', '결론', '결론'] }, draw, at(1, 3), { points: ['결론', '결론', '나'], shift: { move: [0, 2] } })).toEqual(['p0']);
	});

	it('목록 앞의 다른 형제 때문에 차례가 밀려 있으면, 뒤 항목의 글을 고쳐도 앞 항목에 남는다', () => {
		// 마지막 항목은 다음 멈춤점에 나온다
		const late = ({ points }: Content) =>
			`<ul><li>머리</li>${points.slice(0, 2).map((point, index) => `<li id="p${index}">${point}</li>`).join('')}</ul>`;
		const first: AdjustJson = { at: '1/2', tag: 'li', of: 3, text: '결론', size: 40 };
		expect(hitsFrom({ points: ['결론', '결론', '나'] }, late, first)).toEqual(['p0']);
		expect(hitsFrom({ points: ['결론', '결론', '나'] }, late, first, { points: ['결론', '끝', '나'] })).toEqual(['p0']);
	});

	it('다른 칸의 요소에 적은 값은 같은 글의 항목을 옮긴 뒤 그 칸을 고쳐도 남는다', () => {
		const left: AdjustJson = { at: '1/1', tag: 'li', of: 1, text: '결론', size: 40 };
		expect(hitsFrom({ left: '결론' }, draw, left, { points: ['가', '나', '결론'], shift: { move: [1, 2] } }, { left: '왼쪽' })).toEqual(['left']);
	});
});

it('묶음 안에 그린 항목은 어느 항목인지 가릴 수 없으므로, 옮기거나 지운 뒤에는 글로만 찾는다', () => {
	const draw = ({ title, points }: Content) =>
		`<h2 id="title">${title}</h2><ul>${points.map((point, index) => `<li><b id="p${index}">${point}</b></li>`).join('')}</ul>`;
	const place: AdjustJson = { at: '2/2/1', tag: 'b', of: 1, text: '결론', size: 40 };
	expect(hits(draw, place, { points: ['가', '나', '결론'], shift: { move: [1, 2] } }, { title: '새 제목' })).toEqual(['p2']);
	expect(hits(draw, place, { points: ['가', '나'], shift: { remove: 1 } })).toEqual([]);
});

it.each([
	['U+00AD', '\u00AD'], ['U+200B', '\u200B'], ['U+200C', '\u200C'], ['U+200D', '\u200D'], ['U+2060', '\u2060']
])('무대가 빼고 적는 보이지 않는 글자 %s가 내용에 있어도, 글을 고치면 값이 따라간다', (_, unseen) => {
	const draw = ({ points }: Content) => points.map((point, index) => `<p id="p${index}">${point}</p>`).join('');
	const start = { points: ['가', `데이터${unseen}센터`, '나'] };
	const edit: Edit = { points: ['가', `고친${unseen} 글`, '나'] };
	expect(hitsFrom(start, draw, { at: '/points/1', text: '데이터센터', size: 40 }, edit)).toEqual(['p1']);
	expect(hitsFrom(start, draw, { at: '2', tag: 'p', of: 3, text: '데이터센터', size: 40 }, edit)).toEqual(['p1']);
});
