/** 줄로 합친 덱을 손으로 지어, 고친 것이 제자리에 든 덱은 지나가고 다른 버전이나 다른 구간에 붙은 덱은 그 구간이 짚이는지 본다. */
import { describe, expect, it } from 'vitest';
import { segmentLines, strayDeck } from './merged-deck.wire.ts';

type Row = { id: string } & Record<string, unknown>;
const deckOf = (segments: Row[], more: object = {}) => JSON.stringify({ v: 1, id: 'talk', title: '덱', ...more, segments }, null, 2) + '\n';
const text = (...segments: Row[]) => deckOf(segments);
const body = (title: string, sub = '부제', more: object = {}) => ({ scene: 'title', props: { title, kicker: '머리', sub }, beats: [], ...more });
/** 버전마다의 모습. use의 것은 구간 자신이 갖고 나머지는 takes에 남는다 */
const using = (use: string, looks: Record<string, object>): Row => ({
	id: 's', ...looks[use],
	takes: Object.entries(looks).map(([id, look]) => ({ id, name: '버전 ' + id, ...(id === use ? { use: true } : look) }))
});
const alone = (look: object, id = 's'): Row => ({ id, ...look });
const judge = (sides: [Row[], Row[], Row[]], merged: Row[]) => {
	const [base, ours, theirs] = sides.map((rows) => deckOf(rows));
	return strayDeck({ base, ours, theirs }, deckOf(merged));
};
/** 한 구간만 있는 덱에서 어긋났는지 */
const strays = (base: Row, ours: Row, theirs: Row, merged: Row) => !!judge([[base], [ours], [theirs]], [merged])?.segments.includes('s');

const A = body('가');
const B = body('나');
const edited = body('가', '고친 부제');
const both = using('A', { A, B });

describe('쓰는 버전과 고친 버전', () => {
	const cases: [string, [Row, Row, Row], Row, Row][] = [
		['한쪽이 B로 바꾸고 다른 쪽이 쓰던 A를 고쳤다', [both, using('B', { A, B }), using('A', { A: edited, B })],
			using('B', { A: edited, B }), using('B', { A, B: body('나', '고친 부제') })],
		['쪽이 뒤바뀌어도 같다', [both, using('A', { A: edited, B }), using('B', { A, B })],
			using('B', { A: edited, B }), using('B', { A, B: body('나', '고친 부제') })],
		['한쪽이 B로 바꾸고 다른 쪽이 쉬는 B를 고쳤다', [both, using('B', { A, B }), using('A', { A, B: body('나', '고친 부제') })],
			using('B', { A, B: body('나', '고친 부제') }), using('B', { A: edited, B })],
		['승인한 뒤 앞 모습으로 돌아간 라이브에, 실험이 새 모습을 이어 고쳤다', [
			using('s', { k1: A, s: B }), using('k2', { k1: A, k2: B, s: body('다') }), using('s', { k1: A, s: body('다', '고친 부제') })
		], using('k2', { k1: A, k2: B, s: body('다', '고친 부제') }), using('k2', { k1: A, k2: body('나', '고친 부제'), s: body('다') })],
		['버전이 없던 구간에 앞 모습을 남긴 쪽과, 그 구간을 고친 쪽', [alone(A), using('s', { k: A, s: B }), alone(edited)],
			using('s', { k: A, s: body('나', '고친 부제') }), using('s', { k: edited, s: B })],
		['버전이 없던 구간에 옛 모습을 더해 쓰는 쪽과, 그 구간을 고친 쪽', [alone(A), using('old', { s: A, old: B }), alone(edited)],
			using('old', { s: edited, old: B }), using('old', { s: A, old: body('나', '고친 부제') })],
		['하나만 두고 버전을 정리한 쪽과, 그 버전을 고친 쪽', [both, alone(A), using('A', { A: edited, B })], alone(edited), alone(A)],
		['정리한 쪽이 남긴 것이 다른 쪽이 고친 버전이 아니다', [both, alone(B), using('A', { A: edited, B })], alone(B), alone(body('나', '고친 부제'))]
	];
	it.each(cases)('%s', (name, sides, right, wrong) => {
		// 마지막 짝은 고친 A를 지우는 것이라 어느 쪽으로 합쳐도 사람이 골라야 한다
		expect(strays(...sides, right)).toBe(name.startsWith('정리한 쪽이'));
		expect(strays(...sides, wrong)).toBe(true);
	});

	it('둘 다 버전 목록을 잃었어도 서로 다른 버전을 남겼으면 짚는다', () => {
		for (const merged of [alone(B), alone(edited), alone(body('나', '고친 부제'))]) expect(strays(both, alone(B), alone(edited), merged)).toBe(true);
		expect(strays(both, alone(A), alone(A), alone(A))).toBe(false);
	});

	it('서로 다른 버전으로 바꿨으면 어느 쪽을 써도 짚는다', () => {
		const more = { A, B, C: body('다') };
		for (const use of ['B', 'C']) expect(strays(using('A', more), using('B', more), using('C', more), using(use, more))).toBe(true);
	});

	it('손으로 지은 목록에 구간의 id가 없으면, 조상과 모습이 같은 버전 가운데 어디에 들어가도 지나간다', () => {
		const sides = (looks: Record<string, object>): [Row, Row, Row] => [alone(A), using('y', looks), alone(edited)];
		expect(strays(...sides({ x: A, y: A }), using('y', { x: A, y: edited }))).toBe(false);
		expect(strays(...sides({ x: A, y: A }), using('y', { x: edited, y: A }))).toBe(false);
		expect(strays(...sides({ x: A, y: B }), using('y', { x: A, y: body('나', '고친 부제') }))).toBe(true);
	});

	it('이름표와 모습을 나눠 고쳤거나, 한쪽만 고친 구간은 그대로 지나간다', () => {
		const renamed = { ...both, takes: [{ id: 'A', name: '새 이름', use: true }, { id: 'B', name: '버전 B', ...B }] };
		expect(strays(both, renamed, using('A', { A: edited, B }), { ...renamed, ...edited })).toBe(false);
		expect(strays(both, using('B', { A, B }), both, using('B', { A, B }))).toBe(false);
		expect(strays(both, using('B', { A, B }), both, using('B', { A: edited, B }))).toBe(true);
	});

	it('쓰는 버전이 둘이거나 id가 겹치는 목록은 어느 버전을 고쳤는지 몰라 짚는다', () => {
		const twice = { ...both, takes: [{ id: 'A', name: '하나', use: true }, { id: 'A', name: '둘', use: true }] };
		expect(strays(both, twice, using('A', { A: edited, B }), { ...twice, ...edited })).toBe(true);
	});
});

describe('구간과 덱 설정', () => {
	const [a, b, c] = ['a', 'b', 'c'].map((id) => alone(body(id), id));
	const fixed = alone(body('a', '고친 부제'), 'a');

	it('고친 것이 옆 구간에 붙었으면 두 구간을 모두 짚고, 제 구간에 있으면 지나간다', () => {
		const sides: [Row[], Row[], Row[]] = [[a, b, c], [b, a, c], [fixed, b, c]];
		expect(judge(sides, [b, fixed, c])).toBeNull();
		expect(judge(sides, [alone(body('b', '고친 부제'), 'b'), a, c])).toEqual({ segments: ['a', 'b'], unread: false });
	});

	it('지운 구간이 되살아났거나 두 번 들어갔거나 사라졌으면 짚는다', () => {
		expect(judge([[a, b, c], [b, c], [b, c, a]], [b, c, a])).toEqual({ segments: ['a'], unread: false });
		expect(judge([[a, b, c], [b, a, c], [b, c, a]], [b, a, c, a])).toEqual({ segments: ['a'], unread: false });
		expect(judge([[a, b, c], [a, b, c], [fixed, b, c]], [b, c])).toEqual({ segments: ['a'], unread: false });
		// 한쪽이 지우고 다른 쪽이 고친 구간은 어느 쪽이 맞는지 알 수 없다
		for (const merged of [[b, c], [fixed, b, c]]) expect(judge([[a, b, c], [b, c], [fixed, b, c]], merged)).toEqual({ segments: ['a'], unread: false });
	});

	it('목록이 든 칸은 자리와 개수로 본다', () => {
		const beats = (...rows: [number, string?][]) => alone({ ...A, beats: rows.map(([at, notes]) => ({ at, ...(notes && { notes }) })) });
		const base = beats([0.2, '하나'], [0.6, '둘']);
		const noted = beats([0.2, '하나'], [0.6, '고친 둘']);
		expect(strays(base, beats([0.3, '하나'], [0.6, '둘']), noted, beats([0.3, '하나'], [0.6, '고친 둘']))).toBe(false);
		expect(strays(base, beats([0.1, '새것'], [0.2, '하나'], [0.6, '둘']), noted, beats([0.1, '새것'], [0.2, '하나'], [0.6, '고친 둘']))).toBe(false);
		expect(strays(base, beats([0.1, '새것'], [0.2, '하나'], [0.6, '둘']), noted, beats([0.1, '새것'], [0.2, '고친 둘'], [0.6, '둘']))).toBe(true);
	});

	it('섞인 덱 설정은 구간 없이 짚는다', () => {
		const [base, ours, theirs] = [{ w: 1280, h: 720 }, { w: 1920, h: 720 }, { w: 1280, h: 1080 }].map((canvas) => deckOf([a], { canvas }));
		expect(strayDeck({ base, ours, theirs }, deckOf([a], { canvas: { w: 1920, h: 1080 } }))).toBeNull();
		expect(strayDeck({ base, ours, theirs }, ours)).toEqual({ segments: [], unread: false });
	});
});

describe('충돌 표시가 있는 덱', () => {
	const rows = (...segments: Row[]) => segments.map((row) => '    ' + JSON.stringify(row, null, 2).replaceAll('\n', '\n    ')).join(',\n') + '\n';
	const marked = (before: string, ours: string, theirs: string, after: string) =>
		`{\n  "v": 1,\n  "id": "talk",\n  "title": "덱",\n  "segments": [\n${before}<<<<<<< HEAD\n${ours}=======\n${theirs}>>>>>>> 0123abc\n${after}  ]\n}\n`;
	const [a, b, c] = ['a', 'b', 'c'].map((id) => alone(body(id), id));
	const [mine, live] = [alone(body('a', '실험의 부제'), 'a'), alone(body('a', '라이브의 부제'), 'a')];
	const comma = (value: string) => value.replace(/\n$/, ',\n');

	it('두 쪽이 함께 고친 자리에 표시가 있으면 지나가고, 표시 밖에서 어긋난 구간은 짚는다', () => {
		const base = [a, using('A', { A, B }), c];
		const texts = { base: text(...base), ours: text(mine, using('B', { A, B }), c), theirs: text(live, using('A', { A: edited, B }), c) };
		const after = (row: Row) => rows(row, c);
		expect(strayDeck(texts, marked('', comma(rows(mine)), comma(rows(live)), after(using('B', { A: edited, B }))))).toBeNull();
		expect(strayDeck(texts, marked('', comma(rows(mine)), comma(rows(live)), after(using('B', { A, B: body('나', '고친 부제') })))))
			.toEqual({ segments: ['s'], unread: false });
	});

	it('한쪽이 옮긴 구간의 표시처럼 한쪽을 고르면 구간이 둘이 되는 표시는 짚는다', () => {
		const texts = { base: text(a, b, c), ours: text(b, c, a), theirs: text(live, b, c) };
		expect(strayDeck(texts, marked('', '', comma(rows(live)), rows(b, c, a)))).toEqual({ segments: ['a'], unread: false });
	});

	it('푼 글에서 줄 끝의 쉼표만 맞지 않으면 고쳐 읽고, 어느 쪽으로도 읽을 수 없으면 둘 다 고친 구간을 모두 짚는다', () => {
		const texts = { base: text(b, a), ours: text(b), theirs: text(b, live) };
		expect(strayDeck(texts, marked(comma(rows(b)), '', rows(live), ''))).toBeNull();
		const split = { base: text(a, b), ours: text(mine, b), theirs: text(live, b) };
		expect(strayDeck(split, marked('', '{\n', '{\n', ''))).toEqual({ segments: ['a'], unread: false });
	});
});

it('덱으로 읽을 수 없는 쪽이 있으면 구간 없이 짚고, 합친 덱도 읽을 수 없는지 함께 알린다', () => {
	const [base, ours] = [text(both), text(using('B', { A, B }))];
	expect(strayDeck({ base, ours, theirs: '{' }, '{')).toEqual({ segments: [], unread: true });
	expect(strayDeck({ base, ours, theirs: '{' }, ours)).toEqual({ segments: [], unread: false });
	expect(strayDeck({ base: '[]', ours, theirs: ours }, ours)).toEqual({ segments: [], unread: false });
	expect(strayDeck({ base, ours, theirs: text(using('A', { A: edited, B })) }, '{')).toEqual({ segments: ['s'], unread: false });
});

it('한쪽이 같은 id로 베낀 구간은, 조상과 다른 것이 하나만 남았을 때 지나간다', () => {
	const [a, b] = ['a', 'b'].map((id) => alone(body(id), id));
	const copy = alone(body('베껴서 고침'), 'a');
	expect(judge([[a, b], [b], [copy, a, b]], [copy, b])).toBeNull();
	for (const merged of [[copy, a, b], [a, b], [b]]) expect(judge([[a, b], [b], [copy, a, b]], merged)).toEqual({ segments: ['a'], unread: false });
	// 베끼기만 한 구간을 다른 쪽이 지웠으면 남길지 알 수 없다.
	expect(judge([[a, b], [a, b, a], [b]], [b, a])).toEqual({ segments: ['a'], unread: false });
	expect(judge([[a, b], [a, b, a], [b]], [b])).toBeNull();
});

describe('구간을 한 줄로 줄이기', () => {
	const [a, b, c] = ['a', 'b', 'c'].map((id) => alone(body(id), id));
	const [mine, live] = [alone(body('a', '실험의 부제'), 'a'), alone(body('a', '라이브의 부제'), 'a')];
	const lines = (value: string | undefined) => [...(value ?? '').matchAll(/^ {4}"(.+)",?$/gm)].map(([, line]) => line);
	const ids = (value: string | undefined) => {
		const { segments }: { segments: (string | Row)[] } = JSON.parse(value ?? '{}');
		return segments.map((row) => typeof row === 'string' ? row : row.id);
	};

	it('내용이 같은 쪽은 같은 줄이 되고, 되돌린 글은 원문과 바이트까지 같다', () => {
		const texts = { base: text(a, b), ours: text(a, b), theirs: text(live, b) };
		const found = segmentLines(texts, new Set(['a']));
		expect([found?.texts.base, found?.texts.ours, found?.texts.theirs].map(lines)).toEqual([['base a'], ['base a'], ['theirs a']]);
		for (const side of ['base', 'ours', 'theirs'] as const) expect(found?.whole(found.texts[side])).toBe(texts[side]);
		const three = segmentLines({ ...texts, ours: text(mine, b) }, new Set(['a']));
		expect(three?.whole('<<<<<<< HEAD\n    "ours a",\n=======\n')).toBe(
			'<<<<<<< HEAD\n    ' + JSON.stringify(mine, null, 2).replaceAll('\n', '\n    ') + ',\n=======\n');
	});

	it('한쪽이 바꾼 차례를 세 쪽에 맞추고, 한쪽에만 있는 구간은 거기서 앞이던 구간 뒤에 놓는다', () => {
		const added = alone(body('새'), 'd');
		const found = segmentLines({ base: text(a, b, c), ours: text(a, added, b, c), theirs: text(c, live, b) }, new Set(['a']));
		expect([found?.texts.base, found?.texts.ours, found?.texts.theirs].map(ids)).toEqual([
			['c', 'base a', 'b'], ['c', 'base a', 'd', 'b'], ['c', 'theirs a', 'b']
		]);
	});

	it('두 쪽이 차례를 서로 다르게 바꿨거나 같은 id가 둘이거나 읽을 수 없으면 줄이지 않는다', () => {
		const texts = { base: text(a, b, c), ours: text(b, a, c), theirs: text(a, c, b) };
		expect(segmentLines(texts, new Set(['a']))).toBeNull();
		expect(segmentLines({ ...texts, theirs: text(b, a, c, a) }, new Set(['a']))).toBeNull();
		expect(segmentLines({ ...texts, theirs: '{' }, new Set(['a']))).toBeNull();
		expect(segmentLines({ ...texts, theirs: texts.ours }, new Set(['a']))).not.toBeNull();
	});
});
