// @vitest-environment jsdom
// 편집기가 내용을 고치며 다시 적은 값이 무대에서 같은 요소에 걸리는지, 적어 둔 글이 어느 칸의 글인지 두 쪽의 답이 같은지 본다.
import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { applyEdit, type DeckJson, type JsonObject, type SceneMetaJson } from '../../src/slices/deck-editing/index.ts';
import type { ItemShift } from '../../src/slices/deck-editing/edit.client.ts';
import type { AdjustJson } from '../../src/slices/deck-editing/format.wire.ts';
import { textHolders } from '../../src/slices/deck-editing/overlay.values.ts';
import { InvalidValue as InvalidEditorValue } from '../../src/slices/deck-editing/deck-id.values.ts';
import { Props } from '../../src/slices/deck-editing/props.values.ts';
import { readAdjust } from '../../src/slices/stage/deck-plan.wire.ts';
import { createFinder, leavesOf, readScreen } from '../../src/slices/stage/overlay-find.client.ts';
import { holdersOf } from '../../src/slices/stage/same-text.values.ts';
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

const paragraphs = (points: readonly string[]) => points.map((point, index) => `<p id="p${index}">${point}</p>`).join('');
const items = (points: readonly string[]) => points.map((point, index) => `<li id="p${index}">${point}</li>`).join('');

describe('그 글이 한 칸에만 있으면 글로 그 요소를 따라간다', () => {
	const draw = ({ title, points }: Content) => `<h2 id="title">${title}</h2><ul>${items(points)}</ul>`;
	const place: AdjustJson = { at: '2/2', tag: 'li', of: 3, text: '결론', size: 40 };
	const start = { title: '제목' };
	const moved: Edit = { points: ['가', '나', '결론'], shift: { move: [1, 2] } };

	it.each<[string, Edit, string[]]>([
		['옮긴', moved, ['p2']],
		['앞에 끼운', { points: ['앞', '가', '결론', '나'], shift: { insert: 0 } }, ['p2']],
		['앞 항목을 지운', { points: ['결론', '나'], shift: { remove: 0 } }, ['p0']],
		['그 항목을 지운', { points: ['가', '나'], shift: { remove: 1 } }, []]
	])('%s 뒤에도, 이어 다른 칸을 고친 뒤에도 같다', (_, edit, ids) => {
		expect(hitsFrom(start, draw, place, edit)).toEqual(ids);
		expect(hitsFrom(start, draw, place, edit, { title: '새 제목' })).toEqual(ids);
	});

	it('옮긴 항목의 글을 고쳐도 그 항목에 남는다', () => {
		expect(hitsFrom(start, draw, place, moved, { points: ['가', '나', '끝'] })).toEqual(['p2']);
	});
});

/** 장면이 항목마다 날짜와 이름, 설명을 같은 태그로 그린다 */
const timeline = ({ points }: Content) =>
	`<div>${points.map((point, index) => `<section><p>${index}월</p><p id="p${index}">${point}</p><p>설명</p></section>`).join('')}</div>`;
const nameOf = (index: number): AdjustJson => ({ at: `1/${index + 1}/2`, tag: 'p', of: 3, text: '검토', size: 44 });

describe('같은 글이 여러 항목에 있을 때', () => {
	it('그 항목을 지우거나 옮긴 뒤 고쳐도 같은 글의 다른 항목에 옮겨붙지 않는다', () => {
		const start = { points: ['기획', '검토', '검토', '배포'] };
		expect(hitsFrom(start, timeline, nameOf(1))).toEqual(['p1']);
		expect(hitsFrom(start, timeline, nameOf(1), { points: ['기획', '검토', '배포'], shift: { remove: 1 } })).toEqual([]);
		expect(hitsFrom(start, timeline, nameOf(1),
			{ points: ['검토', '기획', '검토', '배포'], shift: { move: [1, 0] } }, { points: ['승인', '기획', '검토', '배포'] })).toEqual([]);
	});

	it('항목 수와 형제의 수가 우연히 같아도 다른 항목의 값으로 보지 않는다', () => {
		const start = { points: ['기획', '검토', '검토'] };
		expect(hitsFrom(start, timeline, nameOf(2), { points: ['기획', '검토', '출시'] })).toEqual(['p2']);
		expect(hitsFrom(start, timeline, nameOf(2), { points: ['기획', '승인', '검토'] })).toEqual(['p2']);
		// 어느 항목이 지워졌는지 가리지 못하므로 어디에도 걸지 않는다
		expect(hitsFrom(start, timeline, nameOf(2), { points: ['기획', '검토'], shift: { remove: 1 } })).toEqual([]);
		// 제목과 지금 보이는 항목 둘
		const flat = ({ title, points }: Content) => `<p id="title">${title}</p>${paragraphs(points.slice(0, 2))}`;
		expect(hitsFrom({ title: '나', points: ['나', '마', '라'] }, flat, { at: '1', tag: 'p', of: 3, text: '나', size: 44 }, { title: '새 제목' })).toEqual(['title']);
	});

	it('강조 표시를 걷고 그린 글도 같은 글로 센다', () => {
		const draw = ({ title, points }: Content) => `<p id="title">${title}</p>${paragraphs(points).replace(/\*\*/g, '')}`;
		const start = { title: '결론', points: ['가', '**결론**'] };
		const place: AdjustJson = { at: '3', tag: 'p', of: 3, text: '결론', size: 44 };
		expect(hitsFrom(start, draw, place, { points: ['가', '**맺음말**'] })).toEqual(['p1']);
		expect(hitsFrom(start, draw, place, { title: '새 제목' })).toEqual(['p1']);
	});

	it('한 번 잃은 값은 같은 글이 하나만 남아도 다시 걸리지 않는다', () => {
		const draw = ({ title, points }: Content) => `<p id="title">${title}</p>${paragraphs(points)}`;
		const start = { title: '결론', points: ['결론', '나', '다'] };
		const place: AdjustJson = { at: '1', tag: 'p', of: 4, text: '결론', size: 44 };
		expect(hitsFrom(start, draw, place, { points: ['나', '다'], shift: { remove: 0 } })).toEqual([]);
		expect(hitsFrom(start, draw, place, { points: ['나', '다'], shift: { remove: 0 } }, { points: ['나', '라'] })).toEqual([]);
	});
});

describe('다른 멈춤점', () => {
	/** 멈춤점마다 걸린 요소. 내용은 고치지 않는다 */
	const stops = (start: Partial<Content>, place: AdjustJson, ...draws: ((points: readonly string[]) => string)[]): string[][] =>
		draws.map((draw) => hitsFrom(start, ({ points }) => draw(points), place));

	it('새 항목을 위에 쌓는 목록에서 같은 글의 앞 항목에 걸리지 않는다', () => {
		const upTo = (count: number) => (points: readonly string[]) =>
			`<ul>${points.slice(0, count).map((point, index) => `<li id="p${index}">${point}</li>`).toReversed().join('')}</ul>`;
		expect(stops({ points: ['가', '나', '가'] }, { at: '1/1', tag: 'li', of: 3, text: '가', size: 60 }, upTo(1), upTo(2), upTo(3)))
			.toEqual([[], [], ['p2']]);
	});

	it('낱말마다 쪼개 그린 글도 내용의 같은 글을 센다', () => {
		const upTo = (count: number) => (points: readonly string[]) => `<div>${points.slice(0, count).map((point, index) =>
			`<p id="p${index}">${point.split(' ').map((word) => `<span>${word}</span>`).join('')}</p>`).join('')}</div>`;
		expect(stops({ points: ['데이터 센터', '전력망', '데이터 센터'] }, { at: '1/3', tag: 'p', of: 3, text: '데이터센터', size: 60 }, upTo(1), upTo(2), upTo(3)))
			.toEqual([[], [], ['p2']]);
	});

	it('따옴표나 번호를 붙여 그린 글이 바뀌면 다른 글로 본다', () => {
		const quote = (at: number) => (points: readonly string[]) => `<blockquote id="p${at}">“${points[at]}”</blockquote>`;
		expect(stops({ points: ['첫 인용', '둘째 인용', '셋째 인용'] }, { at: '1', tag: 'blockquote', of: 1, text: '“첫 인용”', size: 60 }, quote(0), quote(1), quote(2)))
			.toEqual([['p0'], [], []]);
	});
});

describe('번호나 따옴표를 붙여 그린 글', () => {
	const draw = ({ points }: Content) => `<ol>${points.map((point, index) => `<li id="p${index}">${index + 1}. ${point}</li>`).join('')}</ol>`;
	const start = { points: ['첫 인용', '둘째 인용', '200억 원'] };
	const place: AdjustJson = { at: '1/2', tag: 'li', of: 3, text: '2. 둘째 인용', size: 40 };

	it('그 항목을 옮기거나 고치거나 지워도 그 항목을 따라간다', () => {
		const moved: Edit = { points: ['둘째 인용', '첫 인용', '200억 원'], shift: { move: [1, 0] } };
		expect(hitsFrom(start, draw, place, moved)).toEqual(['p0']);
		expect(hitsFrom(start, draw, place, { points: ['첫 인용', '새 인용', '200억 원'] })).toEqual(['p1']);
		expect(hitsFrom(start, draw, place, moved, { points: ['새 인용', '첫 인용', '200억 원'] })).toEqual(['p0']);
		expect(hitsFrom(start, draw, place, { points: ['첫 인용', '200억 원'], shift: { remove: 1 } })).toEqual([]);
	});

	it('숫자로 시작하는 글도 번호와 가린다', () => {
		const amounts = { points: ['100억 원', '200억 원', '300억 원'] };
		const second: AdjustJson = { ...place, text: '2. 200억 원' };
		expect(hitsFrom(amounts, draw, second, { points: ['200억 원', '100억 원', '300억 원'], shift: { move: [1, 0] } })).toEqual(['p0']);
		expect(hitsFrom(amounts, draw, second, { points: ['100억 원', '300억 원'], shift: { remove: 1 } })).toEqual([]);
	});

	it('같은 글의 항목이 또 있으면 옮긴 뒤에는 걸지 않는다', () => {
		const twins = { points: ['인용', '인용', '나'] };
		expect(hitsFrom(twins, draw, { ...place, text: '2. 인용' }, { points: ['인용', '나', '인용'], shift: { move: [1, 2] } })).toEqual([]);
	});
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

describe('적어 둔 글이 든 칸을 편집기와 무대가 같게 찾는다', () => {
	const long = '아주 긴 설명을 이어 적은 글이라 자리에는 앞부분만 적힌다. '.repeat(4);
	const props = {
		strong: '**강조** 표시가 든 글', marks: '[전력] 수요 {최대}', formula: '$x_{2}$ 농도', price: '$5 에서 ~5% 로', spaced: '낱말  사이의\t빈칸',
		unseen: '줄을\u00AD막은\u200B글', long, composed: '\uAC00\uB098', decomposed: '\u1100\u1161\u1102\u1161\u1103\u1161', lines: '첫 줄\n**둘째** 줄\n끝 줄',
		item: ['둘째 항목', '200억 원'], quarter: '분기 실적', number: 60, twin: ['같은 글', '같은 **글**']
	};
	type Answer = Partial<Record<'exact' | 'dressed' | 'alike', string[]>>;
	const answerOf = (holders: { readonly [K in keyof Required<Answer>]: readonly { readonly cell: { readonly path: readonly string[] }; readonly line: number | null }[] }): Answer =>
		Object.fromEntries(Object.entries(holders).filter(([, found]) => found.length > 0)
			.map(([name, found]) => [name, found.map(({ cell, line }) => cell.path.join('/') + (line === null ? '' : `:${line}`))]));

	it.each([
		['강조 표시를 걷은 글', '강조 표시가 든 글', { exact: ['strong'] }],
		['강조 표시째 적은 글', '**강조** 표시가 든 글', { exact: ['strong'] }],
		['괄호를 걷은 글', '전력 수요 최대', { exact: ['marks'] }],
		['수식 기호를 걷은 글', 'x2 농도', { exact: ['formula'] }],
		['짝이 없는 기호가 든 글', '$5 에서 ~5% 로', { exact: ['price'] }],
		['빈칸 없이 붙은 글', '낱말사이의빈칸', { exact: ['spaced'] }],
		['보이지 않는 글자가 빠진 글', '줄을막은글', { exact: ['unseen'] }],
		['80자에서 잘린 글', long.slice(0, 80).trimEnd(), { exact: ['long'] }],
		['80자가 못 되는 앞부분', long.slice(0, 40).trimEnd(), {}],
		['모아쓴 글(NFC)', '\uAC00\uB098', { exact: ['composed'] }],
		['풀어쓴 글(NFD)', '\u1100\u1161\u1102\u1161\u1103\u1161', { exact: ['decomposed'] }],
		['다른 꼴로 적은 글', '\u1100\u1161\u1102\u1161', {}],
		['여러 줄인 글의 온 글', '첫 줄 둘째 줄 끝 줄', { exact: ['lines'] }],
		['여러 줄인 글의 한 줄', '둘째 줄', { exact: ['lines:1'] }],
		['번호를 붙여 그린 글', '2. 둘째 항목', { dressed: ['item/0'] }],
		['번호를 붙여 그린, 숫자로 시작하는 글', '2 200억 원', { dressed: ['item/1'] }],
		['따옴표를 붙여 그린 글', '“둘째 항목”', { dressed: ['item/0'] }],
		['붙인 번호인지 글인지 가리기 어려운 글', '3분기 실적', { alike: ['quarter'] }],
		['숫자만 다른 글', '1,200억 원', { alike: ['item/1'] }],
		['수 칸의 수', '60', {}],
		['여러 칸에 든 글', '같은 글', { exact: ['twin/0', 'twin/1'] }],
		['어디에도 없는 글', '장면이 지은 글', {}]
	] satisfies [string, string, Answer][])('%s', (_, written, expected) => {
		const read = Props.parse(props);
		if (read instanceof InvalidEditorValue) throw new Error('시험의 내용이 틀렸다');
		expect(answerOf(textHolders(read, written)), '편집기').toEqual(expected);
		expect(answerOf(holdersOf(leavesOf(props).filter(({ isNumber }) => !isNumber), written)), '무대').toEqual(expected);
	});

	it('견주는 함수는 두 조각에 같은 파일로 둔다', async () => {
		const [stage, editor] = await Promise.all(['stage', 'deck-editing'].map((slice) => readFile(`src/slices/${slice}/same-text.values.ts`, 'utf8')));
		expect(editor).toBe(stage);
	});
});
