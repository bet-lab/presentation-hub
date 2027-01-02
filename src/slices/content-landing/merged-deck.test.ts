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
/** 버전을 하나만 남긴 구간이다. 그 버전의 id가 구간의 것과 다르면 take에 남는다 */
const only = (take: string, look: object): Row => ({ ...alone(look), take });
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
		['하나만 두고 버전을 정리한 쪽과, 그 버전을 고친 쪽', [both, only('A', A), using('A', { A: edited, B })], only('A', edited), only('A', A)],
		['하나만 남은 뒤 옛 모습을 더해 쓰는 쪽과, 남은 것을 고친 쪽', [only('A', A), using('old', { A, old: B }), only('A', edited)],
			using('old', { A: edited, old: B }), using('old', { A, old: body('나', '고친 부제') })]
	];
	it.each(cases)('%s', (_, sides, right, wrong) => {
		expect(strays(...sides, right)).toBe(false);
		expect(strays(...sides, wrong)).toBe(true);
	});

	it('다른 쪽이 고친 버전을 지웠으면 어떻게 합쳐도 짚는다', () => {
		const fixed = using('A', { A: edited, B });
		const retold = body('다', '고친 부제');
		// B로 바꾸고 A를 지웠다. 그 뒤 B를 다시 써도 고친 A와는 다른 버전이다
		for (const merged of [only('B', B), only('B', body('나', '고친 부제')), fixed]) expect(strays(both, only('B', B), fixed, merged)).toBe(true);
		for (const merged of [only('B', body('다')), only('B', retold)]) expect(strays(both, only('B', body('다')), fixed, merged)).toBe(true);
		// 그 뒤 목록이 다시 생겨도 구간의 id를 다른 버전에 다시 주지 않는다
		const base = using('s', { k: A, s: B });
		const again = using('k', { k2: A, k: body('다') });
		const sides: [Row, Row, Row] = [base, again, using('s', { k: A, s: body('나', '고친 부제') })];
		for (const merged of [again, using('k', { k2: A, k: retold })]) expect(strays(...sides, merged)).toBe(true);
	});

	it('둘 다 버전 목록을 잃었어도 서로 다른 버전을 남겼으면 짚는다', () => {
		for (const [take, look] of [['B', B], ['A', edited], ['B', body('나', '고친 부제')]] as const) {
			expect(strays(both, only('B', B), only('A', edited), only(take, look))).toBe(true);
		}
		expect(strays(both, only('A', edited), only('A', body('다')), only('A', body('다', '고친 부제')))).toBe(false);
	});

	it('서로 다른 버전으로 바꿨으면 어느 쪽을 써도 짚는다', () => {
		const more = { A, B, C: body('다') };
		for (const use of ['B', 'C']) expect(strays(using('A', more), using('B', more), using('C', more), using(use, more))).toBe(true);
	});

	it('버전이 없던 구간의 id가 목록에 없으면 어느 버전을 고쳤는지 짐작하지 않는다', () => {
		const sides: [Row, Row, Row] = [alone(A), using('y', { x: A, y: A }), alone(edited)];
		for (const looks of [{ x: A, y: edited }, { x: edited, y: A }]) expect(strays(...sides, using('y', looks))).toBe(true);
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

	it('목록과 take가 함께 남으면 짚는다', () => {
		const more = using('A', { A, B, C: body('다') });
		expect(strays(both, only('A', A), more, { ...more, take: 'A' })).toBe(true);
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

	it('한쪽이 목록 안에서 항목을 옮겼으면 옆 항목에 붙은 수정을 짚는다', () => {
		const box = (name: string, x: number, more: object = {}) => ({ text: name, x, y: 200, size: 24, color: 'ink', ...more });
		const boxes = (...rows: object[]) => alone({ ...A, props: { title: '가', boxes: rows } });
		const [first, second, third] = [box('가', 100), box('나', 500), box('다', 900)];
		const red = box('가', 100, { color: 'red' });
		const base = boxes(first, second, third);
		const sides: [Row, Row, Row] = [base, boxes(second, first, third), boxes(red, second, third)];
		expect(strays(...sides, boxes(second, red, third))).toBe(false);
		expect(strays(...sides, boxes(box('나', 500, { color: 'red' }), first, third))).toBe(true);
		// 자리를 그대로 두고 글과 위치를 고친 것은 옮긴 것이 아니다
		const moved = [base, boxes(box('라', 120), box('마', 520), third), boxes(red, second, third)] as const;
		expect(strays(...moved, boxes(box('라', 120, { color: 'red' }), box('마', 520), third))).toBe(false);
		// 짧은 값의 목록도 같다
		const points = (...rows: [number, number][]) => alone({ ...A, props: { points: rows } });
		expect(strays(points([1, 9], [2, 9]), points([2, 9], [1, 9]), points([1, 7], [2, 9]), points([2, 7], [1, 9]))).toBe(true);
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
		// 본 것만 답하라고 하면 읽지 못한 덱에서는 짚지 않는다
		expect(strayDeck(split, marked('', '{\n', '{\n', ''), true)).toBeNull();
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
	/** 구간의 줄만 고른다. 나머지는 세 쪽에 똑같이 놓인 줄이어야 한다 */
	const ids = (value: string | undefined) => {
		const { segments }: { segments: (string | Row)[] } = JSON.parse(value ?? '{}');
		return segments.flatMap((row) => typeof row !== 'string' ? row.id : /^(?:base|ours|theirs) /.test(row) ? row : []);
	};
	const between = (value: string | undefined) => (value ?? '').split('\n').filter((line) => /^ {4}"fence /.test(line));
	const block = (row: Row) => '    ' + JSON.stringify(row, null, 2).replaceAll('\n', '\n    ');
	const mark = (ours: string, theirs: string) => '<<<<<<< HEAD\n' + ours + '=======\n' + theirs + '>>>>>>> 0123abc\n';

	it('내용이 같은 쪽은 같은 줄이 되고, 되돌린 글은 원문과 바이트까지 같다', () => {
		const texts = { base: text(a, b), ours: text(a, b), theirs: text(live, b) };
		const found = segmentLines(texts, new Set(['a']));
		expect([found?.texts.base, found?.texts.ours, found?.texts.theirs].map(ids)).toEqual([['base a', 'base b'], ['base a', 'base b'], ['theirs a', 'base b']]);
		for (const side of ['base', 'ours', 'theirs'] as const) expect(found?.whole(found.texts[side])).toBe(texts[side]);
	});

	it('둘 다 고쳤지만 고르지 않은 구간만 글 그대로 두어 칸마다 합쳐지게 한다', () => {
		const other = [alone(body('b', '실험의 b'), 'b'), alone(body('라이브의 b'), 'b')];
		const texts = { base: text(a, b, c), ours: text(mine, other[0], c), theirs: text(live, other[1], c) };
		expect(ids(segmentLines(texts, new Set(['a']))?.texts.ours)).toEqual(['ours a', 'b', 'base c']);
		expect(ids(segmentLines(texts, new Set(['a', 'b']))?.texts.theirs)).toEqual(['theirs a', 'theirs b', 'base c']);
	});

	it('구간마다 세 쪽에 같은 줄을 넷씩 두고, 되돌릴 때 걷는다', () => {
		const found = segmentLines({ base: text(a, b), ours: text(a), theirs: text(live, b) }, new Set(['a']));
		const [base, ours, theirs] = [found?.texts.base, found?.texts.ours, found?.texts.theirs].map(between);
		expect(base).toHaveLength(8);
		expect(new Set(base).size).toBe(8);
		expect([ours, theirs]).toEqual([base, base]);
	});

	it('마지막 구간이 충돌이면 어느 쪽을 골라도 읽을 수 있게 쉼표를 맞춘다', () => {
		const texts = { base: text(b, a), ours: text(b, mine), theirs: text(b, live) };
		const lined = segmentLines(texts, new Set(['a']));
		const conflict = (ours: string, theirs: string) => (lined?.texts.base ?? '').replace('    "base a",\n', mark(ours, theirs));
		const picked = (merged: string, side: 1 | 2) => merged.replace(/<{7} HEAD\n([^]*?)={7}\n([^]*?)>{7} 0123abc\n/, '$' + side);
		const both = lined?.whole(conflict('    "ours a",\n', '    "theirs a",\n')) ?? '';
		expect(both).toContain(mark(block(mine) + '\n', block(live) + '\n'));
		expect([picked(both, 1), picked(both, 2)]).toEqual([texts.ours, texts.theirs]);
		// 한쪽이 지운 구간이면 앞 구간의 끝줄이 함께 든다
		const removed = lined?.whole(conflict('', '    "theirs a",\n')) ?? '';
		expect(removed).toContain(mark('    }\n', '    },\n' + block(live) + '\n'));
		expect([picked(removed, 1), picked(removed, 2)]).toEqual([text(b), texts.theirs]);
	});

	it('한쪽이 바꾼 차례를 세 쪽에 맞추고, 한쪽에만 있는 구간은 거기서 앞이던 구간 뒤에 놓는다', () => {
		const added = alone(body('새'), 'd');
		const found = segmentLines({ base: text(a, b, c), ours: text(a, added, b, c), theirs: text(c, live, b) }, new Set(['a']));
		expect([found?.texts.base, found?.texts.ours, found?.texts.theirs].map(ids)).toEqual([
			['base c', 'base a', 'base b'], ['base c', 'base a', 'ours d', 'base b'], ['base c', 'theirs a', 'base b']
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

it('버전을 바꾼 쪽에 구역은 구간별로, 링크와 표시는 원래 버전별로 합친다', () => {
	const change = { links: [{ at: '/title', to: { segment: 'next' } }], marks: [{ at: '/title', text: '앞', bold: true }] };
	const switched = using('B', { A, B });
	const changed = { ...using('A', { A: { ...A, ...change }, B }), section: 'first' };
	const right = { ...using('B', { A: { ...A, ...change }, B }), section: 'first' };
	expect(strays(both, switched, changed, right)).toBe(false);
	expect(strays(both, switched, changed, { ...switched, section: 'first', ...change })).toBe(true);
	expect(strays(both, switched, changed, { ...right, section: undefined })).toBe(true);
});

it('한쪽의 발표 제외와 다른 쪽의 내용 수정이 모두 남아야 한다', () => {
	const skip = alone({ ...A, skip: true });
	expect(strays(alone(A), skip, alone(edited), alone({ ...edited, skip: true }))).toBe(false);
	expect(strays(alone(A), skip, alone(edited), alone(edited))).toBe(true);
	expect(strays(alone(A), skip, alone(edited), skip)).toBe(true);
});
