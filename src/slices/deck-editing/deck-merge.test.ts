/** 바깥 판과 내 편집을 합쳐도 되는 때와 사람에게 물어야 하는 때를 표로 고정한다. */
import { describe, expect, it } from 'vitest';
import { deckDifference } from './deck-difference.wire.ts';
import { joinedNotice, leavesView, mergeDecks, rebaseHistory, startingDeck } from './deck-merge.client.ts';
import type { EditHistory, InverseJson } from './edit.client.ts';
import { formatDeck, type DeckJson, type SegmentJson, type TakeJson } from './format.wire.ts';

const segment = (id: string, title = id, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [], ...more });
const deck = (segments: SegmentJson[], more: Partial<DeckJson> = {}): DeckJson =>
	({ v: 1, id: 'demo', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments, ...more });
/** 글자마다 구간 하나다. 대문자는 글을 고친 같은 구간, 작은따옴표를 붙이면 다르게 고친 것이다 */
const row = (text: string, more: Partial<DeckJson> = {}) =>
	deck((text.match(/[a-zA-Z]'?/g) ?? []).map((mark) => segment(mark[0].toLowerCase(), mark)), more);
const shape = (merged: DeckJson | null) => merged && merged.segments.map(({ props }) => String(props.title)).join('');
const ASK = null;

describe('구간', () => {
	it.each([
		['서로 다른 구간을 고쳤다', 'abcd', 'Abcd', 'abCd', 'AbCd'],
		['바깥만 바뀌었다', 'abc', 'abc', 'xaBc', 'xaBc'],
		['나만 고쳤다', 'abc', 'aBc', 'abc', 'aBc'],
		['둘이 같은 것으로 고쳤다', 'abc', 'aBc', 'aBC', 'aBC'],
		['같은 구간을 다르게 고쳤다', 'abc', 'aBc', "aB'c", ASK],
		['나는 지우고 바깥은 다른 구간을 고쳤다', 'abc', 'ac', 'abC', 'aC'],
		['둘 다 같은 구간을 지웠다', 'abc', 'ac', 'aC', 'aC'],
		['내가 지운 구간을 바깥이 고쳤다', 'abc', 'ac', 'aBc', ASK],
		['바깥이 지운 구간을 내가 고쳤다', 'abc', 'aBc', 'ac', ASK],
		['내가 더하고 바깥이 다른 구간을 고쳤다', 'abc', 'abxc', 'Abc', 'Abxc'],
		['서로 다른 틈에 더했다', 'abc', 'xabc', 'abcy', 'xabcy'],
		['둘이 같은 틈에 더했다', 'abc', 'abxc', 'abyc', ASK],
		['둘이 끝에 더했다', 'ab', 'abx', 'aby', ASK],
		['둘이 같은 틈에 같은 것을 더했다', 'abc', 'abxc', 'Abxc', 'Abxc'],
		['둘이 다른 틈에 같은 구간을 더했다', 'abc', 'axbc', 'abxc', ASK],
		['내가 더한 자리의 앞 구간을 바깥이 지웠다', 'abc', 'abxc', 'ac', ASK],
		['내가 더한 자리의 뒤 구간을 바깥이 지웠다', 'abc', 'abxc', 'ab', ASK],
		['내가 지운 자리에 새로 더했다', 'abc', 'axc', 'abC', 'axC'],
		['내가 지운 구간 옆에 바깥이 더했다', 'abc', 'ac', 'abyc', ASK],
		['빈 덱에 둘이 더했다', '', 'x', 'y', ASK],
		['나만 옮기고 바깥은 고쳤다', 'abcd', 'dabc', 'aBcd', 'daBc'],
		['내가 고치고 바깥만 옮겼다', 'abcd', 'Abcd', 'bacd', 'bAcd'],
		['둘 다 옮겼다', 'abcd', 'bacd', 'abdc', ASK],
		['둘이 똑같이 옮겼다', 'abcd', 'bacd', 'bacD', 'bacD'],
		['내가 옮긴 구간을 바깥이 지웠다', 'abcd', 'dabc', 'abc', ASK],
		['내가 옮기고 바깥은 옮기지 않은 틈에 더했다', 'abcd', 'bacd', 'abcyd', 'bacyd'],
		['내가 벌린 틈에 바깥이 더했다', 'abcd', 'acbd', 'abycd', ASK],
		['내가 더한 틈을 바깥이 옮겨 벌렸다', 'abcd', 'abxcd', 'acbd', ASK]
	])('%s: %s, %s | %s', (_, base, mine, theirs, merged) => {
		const result = mergeDecks(row(base), row(mine), row(theirs));
		expect(shape(result)).toBe(merged);
		// 어느 쪽에서 보아도 답이 같다
		expect(mergeDecks(row(base), row(theirs), row(mine))).toEqual(result);
	});

	it('노트나 버전만 고쳐도 구간을 고친 것이다', () => {
		const noted = (id: string, notes: string) => segment(id, id, { notes });
		const [a, b] = [segment('a'), segment('b')];
		expect(mergeDecks(deck([a, b]), deck([noted('a', '내 노트'), b]), deck([a, noted('b', '바깥 노트')]))?.segments.map(({ notes }) => notes))
			.toEqual(['내 노트', '바깥 노트']);
		expect(mergeDecks(deck([a, b]), deck([noted('a', '내 노트'), b]), deck([segment('a', '바깥 글'), b]))).toBeNull();
	});
});

describe('덱 설정', () => {
	it.each<[string, Partial<DeckJson>, Partial<DeckJson>, Partial<DeckJson> | null]>([
		['서로 다른 설정', { title: '내 제목' }, { theme: 'dark', pageFrame: true }, { title: '내 제목', theme: 'dark', pageFrame: true }],
		['같은 설정을 다르게', { title: '내 제목' }, { title: '바깥 제목' }, null],
		['같은 설정을 같게', { title: '새 제목' }, { title: '새 제목', theme: 'dark' }, { title: '새 제목', theme: 'dark' }],
		['글자와 제목', { type: { scale: 1.1 } }, { title: '바깥 제목' }, { type: { scale: 1.1 }, title: '바깥 제목' }],
		['글자 안의 다른 값도 한 항목이다', { type: { scale: 1.1 } }, { type: { title: { weight: 700 } } }, null],
		['글꼴은 테마가 싣는 것이라 테마와 얽힌다', { type: { title: { font: 'Serif' } } }, { theme: 'dark' }, null]
	])('%s', (_, mine, theirs, merged) => {
		const result = mergeDecks(row('ab'), row('ab', mine), row('ab', theirs));
		expect(result).toEqual(merged && row('ab', merged));
		expect(mergeDecks(row('ab'), row('ab', theirs), row('ab', mine))).toEqual(result);
	});

	it('켠 설정을 한쪽이 끈 것도 합친다', () => {
		const on = row('ab', { pageFrame: true, type: { scale: 1.2 } });
		expect(mergeDecks(on, row('ab', { type: { scale: 1.2 } }), row('aB', { pageFrame: true, type: { scale: 1.2 } }))).toEqual(row('aB', { type: { scale: 1.2 } }));
	});

	it('비율이 바뀌면 다른 쪽이 구간에 손대지 않았을 때만 합친다', () => {
		const tall = { canvas: { w: 1280, h: 800 } } as const;
		expect(mergeDecks(row('ab'), row('ab', tall), row('ab', { title: '바깥 제목' }))).toEqual(row('ab', { ...tall, title: '바깥 제목' }));
		for (const side of ['Ab', 'abx', 'a', 'ba']) {
			expect(mergeDecks(row('ab'), row('ab', tall), row(side))).toBeNull();
			expect(mergeDecks(row('ab'), row(side), row('ab', tall))).toBeNull();
		}
		// 비율을 바꾼 쪽이 구간도 고쳤다
		expect(shape(mergeDecks(row('ab'), row('Ab', tall), row('ab', { title: '바깥 제목' })))).toBe('Ab');
	});
});

describe('함께 움직이는 구간', () => {
	const linked = (id: string, title = 'p') => segment(id, title, { part: 'p' });
	const paired = (id: string, use: 'old' | 'new', pair = '짝'): SegmentJson => {
		const label = (name: 'old' | 'new') => ({ id: name, name, ...(name === 'new' ? { pair } : {}) });
		const takes = (['old', 'new'] as const).map((name): TakeJson =>
			name === use ? { ...label(name), use: true } : { ...label(name), scene: 'title', sceneVersion: 1, seed: 1, props: { title: name }, beats: [] });
		return segment(id, use, { takes });
	};
	const [a, c, d] = ['a', 'c', 'd'].map((id) => segment(id));

	it('이어진 구간의 한쪽을 나누는 사이 바깥이 이어진 다른 구간을 고치면 묻는다', () => {
		const base = deck([a, linked('p1'), linked('p2'), d]);
		const split = deck([a, linked('p1', 'p 앞'), linked('p3'), linked('p2'), d]);
		expect(mergeDecks(base, split, deck([a, linked('p1'), linked('p2', 'p 뒤'), d]))).toBeNull();
		expect(mergeDecks(base, deck([a, linked('p2'), linked('p1'), d]), deck([a, linked('p1'), linked('p2', 'p 뒤'), d]))).toBeNull();
		// 묶음 밖을 고친 것은 합친다
		expect(shape(mergeDecks(base, split, deck([segment('a', 'A'), linked('p1'), linked('p2'), d])))).toBe('Ap 앞ppd');
	});

	it('같은 이름의 묶음을 둘이 새로 만들면 묻는다', () => {
		const base = deck([a, c, d]);
		expect(mergeDecks(base, deck([linked('a'), linked('x'), c, d]), deck([a, c, linked('d'), linked('y')]))).toBeNull();
	});

	it('짝인 버전을 함께 바꾸는 사이 바깥이 다른 짝의 버전을 고치면 묻고, 짝이 아닌 구간이면 합친다', () => {
		const base = deck([paired('a', 'old'), paired('c', 'old'), d]);
		const swapped = deck([paired('a', 'new'), paired('c', 'new'), d]);
		expect(mergeDecks(base, swapped, deck([paired('a', 'old'), paired('c', 'old'), segment('d', 'D')]))?.segments.map(({ props }) => props.title))
			.toEqual(['new', 'new', 'D']);
		// 바깥이 짝이 같은 버전을 다른 구간에 남겼다
		expect(mergeDecks(base, swapped, deck([paired('a', 'old'), paired('c', 'old'), paired('d', 'old')]))).toBeNull();
		expect(mergeDecks(base, swapped, deck([paired('a', 'old'), paired('c', 'old'), paired('d', 'old', '다른 짝')]))).not.toBeNull();
	});
});

/** 실패해도 같은 덱이 다시 나오게 씨앗을 고정한 난수 */
function random(seed: number) {
	let state = seed;
	return (below: number) => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return Math.floor(state / 2 ** 32 * below);
	};
}

it('합친 덱에는 두 쪽의 편집이 모두 있고 어느 쪽도 하지 않은 편집은 없다', () => {
	let merged = 0;
	for (let seed = 1; seed <= 4000; seed++) {
		const pick = random(seed);
		const base = row('abcdef');
		const side = (added: string) => {
			let { segments } = base;
			let title = base.title;
			for (let turn = pick(3); turn >= 0; turn--) {
				const at = pick(segments.length);
				const kind = pick(5);
				if (kind === 0) segments = segments.map((item, index) => (index === at ? segment(item.id, item.id + ['!', '?'][pick(2)]) : item));
				else if (kind === 1) segments = segments.toSpliced(at, 1);
				else if (kind === 2) segments = segments.toSpliced(at, 0, segment(added + turn));
				else if (kind === 3) segments = segments.toSpliced(at, 1).toSpliced(pick(segments.length), 0, segments[at]);
				else title = ['가', '나'][pick(2)];
			}
			return deck(segments, { title });
		};
		const mine = side('m');
		const theirs = side('t');
		const result = mergeDecks(base, mine, theirs);
		if (!result) continue;
		merged++;
		const [byMe, byThem] = [deckDifference(base, mine), deckDifference(base, theirs)];
		const [fromMine, fromTheirs] = [deckDifference(mine, result), deckDifference(theirs, result)];
		const subset = (some: string[], all: string[]) => expect(all, 'seed ' + seed).toEqual(expect.arrayContaining(some));
		for (const kind of ['added', 'removed', 'changed', 'settings'] as const) {
			subset(fromMine[kind], byThem[kind]);
			subset(fromTheirs[kind], byMe[kind]);
			// 한쪽이 한 것은 다른 쪽도 똑같이 했거나 합친 덱에서 다른 쪽의 덱과 달라야 한다
			const both = (id: string) => [byMe, byThem].every((side) => side[kind].some((one) => one === id));
			subset(byThem[kind].filter((id) => !both(id)), fromMine[kind]);
			subset(byMe[kind].filter((id) => !both(id)), fromTheirs[kind]);
		}
		// 둘 다 옮긴 것이 아니면 한쪽의 차례가 그대로 남는다
		if (!byThem.moved.length) expect(fromMine.moved, 'seed ' + seed).toEqual([]);
		if (!byMe.moved.length) expect(fromTheirs.moved, 'seed ' + seed).toEqual([]);
		expect(new Set(result.segments.map(({ id }) => id)).size).toBe(result.segments.length);
		expect(mergeDecks(base, theirs, mine)).toEqual(result);
	}
	// 물어보기만 하는 규칙은 이 시험을 저절로 통과한다
	expect(merged).toBeGreaterThan(800);
});

describe('답을 받지 못한 저장이 바깥 판에 들어 있는지', () => {
	it.each([
		['답을 받지 못한 저장이 없다', 'abc', [], 'abC', 'abc'],
		['저장되지 않았다', 'abc', ['Abc'], 'abC', 'abc'],
		['저장된 뒤에 바깥이 다른 구간을 고쳤다', 'abc', ['Abc'], 'AbC', 'Abc'],
		['지운 것이 저장된 뒤에 바깥이 고쳤다', 'abc', ['bc'], 'bC', 'bc'],
		['지운 것이 저장되지 않았다', 'abc', ['bc'], 'abC', 'abc'],
		['앞의 것만 늦게 저장됐다', 'abcd', ['Abcd', 'ABcd'], 'AbcD', 'Abcd'],
		['뒤의 것까지 저장됐다', 'abcd', ['Abcd', 'ABcd'], 'ABcD', 'ABcd'],
		['한쪽을 되돌려 보낸 것보다 먼저 보낸 것이 저장됐다', 'abcd', ['ABcd', 'Abcd'], 'ABcD', 'ABcd'],
		['바깥이 저장된 구간을 또 고쳐 가릴 수 없다', 'abc', ['Abc'], "A'bc", ASK],
		['바깥이 그 가운데 하나만 똑같이 고쳤다', 'abc', ['ABc'], 'AbC', ASK]
	])('%s', (_, base, sent, theirs, start) => {
		expect(shape(startingDeck(row(base), sent.map((text) => row(text)), row(theirs)))).toBe(start);
	});
});

describe('이력에 바깥 변경을 얹기', () => {
	/** 앞에서부터의 덱들. 마지막에서 두 번 되돌려 다시 실행할 것도 둘 둔다 */
	function history(...decks: DeckJson[]): EditHistory {
		const inverse = (to: DeckJson, from: DeckJson) => ({ kind: 'restore' as const, deck: JSON.parse(JSON.stringify(to)), expected: formatDeck(from) });
		const now = decks.length - 3;
		return {
			deck: decks[now],
			past: decks.slice(0, now).map((to, index) => inverse(to, decks[index + 1])),
			future: [inverse(decks[now + 2], decks[now + 1]), inverse(decks[now + 1], decks[now])]
		};
	}
	const titles = ({ deck: before }: EditHistory['past'][number]) => {
		const { segments }: DeckJson = JSON.parse(JSON.stringify(before));
		return segments.map(({ props }) => props.title).join('');
	};
	const texts = ({ past, future }: EditHistory) => [past, future].map((steps) => steps.map(titles));

	function rebase(before: EditHistory, base: DeckJson, theirs: DeckJson) {
		const source = new Map<InverseJson, InverseJson>();
		const join = (state: DeckJson) => mergeDecks(base, state, theirs);
		const joined = join(before.deck);
		if (!joined) throw new Error('합칠 수 없습니다.');
		const after = rebaseHistory(before, joined, join, (from, to) => source.set(to, from));
		const kept = (side: 'past' | 'future') => after[side].map((step) => before[side].findIndex((item) => item === source.get(step)));
		return { after, kept };
	}

	it('칸마다 바깥의 편집을 얹고, 다음에 되돌릴 덱과 견줄 글을 맞춘다', () => {
		const [base, theirs] = [row('abc'), row('abCy')];
		const before = history(row('abc'), row('Abc'), row('ABc'), row('Bc'), row('B'));
		const { after, kept } = rebase(before, base, theirs);
		expect(texts(after)).toEqual([['abCy', 'AbCy'], ['BCy']]);
		expect(kept('past')).toEqual([0, 1]);
		// 다시 실행하면 바깥이 고친 c가 지워질 칸부터 뒤는 버린다
		expect(kept('future')).toEqual([1]);
		expect(after.past.map(({ expected }) => expected)).toEqual([row('AbCy'), row('ABCy')].map(formatDeck));
		expect(after.future.map(({ expected }) => expected)).toEqual([formatDeck(row('ABCy'))]);
	});

	it('되돌리면 바깥의 편집이 사라질 칸과 그 앞은 버린다', () => {
		// b는 저장하기 전에 내가 고쳤고, 그 판에서 바깥이 다시 고쳤다
		const [base, theirs] = [row('aBc'), row("aB'c")];
		const before = history(row('abc'), row('aBc'), row('aBC'), row('aBC'), row('aBC'));
		const { after, kept } = rebase(before, base, theirs);
		expect(texts(after)[0]).toEqual(["aB'c"]);
		expect(kept('past')).toEqual([1]);
	});

	it('바깥도 똑같이 고쳐 아무것도 되돌리지 않게 된 칸은 뺀다', () => {
		const [base, theirs] = [row('abc'), row('Abc')];
		const before = history(row('abc'), row('Abc'), row('ABc'), row('ABc'), row('ABc'));
		const { after, kept } = rebase(before, base, theirs);
		expect(texts(after)).toEqual([['Abc'], []]);
		expect(kept('past')).toEqual([1]);
		expect(kept('future')).toEqual([]);
	});
});

describe('담은 것을 알리는 말', () => {
	const said = (mine: string, joined: string, more: Partial<DeckJson> = {}) => joinedNotice(row(mine), row(joined, more), (id) => '「' + id + '」');
	it.each([
		['abc', 'abC', {}, '다른 곳에서 고친 3번 슬라이드를 함께 담았습니다.'],
		['abc', 'AbC', {}, '다른 곳에서 고친 1번, 3번 슬라이드를 함께 담았습니다.'],
		['abcde', 'ABCDe', {}, '다른 곳에서 고친 슬라이드 4장을 함께 담았습니다.'],
		['abc', 'abxc', {}, '다른 곳에서 더한 3번 슬라이드를 함께 담았습니다.'],
		['abc', 'ac', {}, '다른 곳에서 바뀐 것을 함께 담았습니다. 「b」 뺌'],
		['abc', 'xaBc', { title: '새 제목' }, '다른 곳에서 바뀐 것을 함께 담았습니다. 3번 고침 · 1번 더함 · 덱 제목 바뀜'],
		['abcde', 'ABCD', {}, '다른 곳에서 바뀐 것을 함께 담았습니다. 슬라이드 4장 고침 · 「e」 뺌'],
		['abc', 'abc', { theme: 'dark', title: '새 제목' }, '다른 곳에서 바뀐 것을 함께 담았습니다. 덱 제목, 테마 바뀜'],
		['abc', 'abc', {}, null]
	])('%s에 %s', (mine, joined, more, text) => {
		expect(said(mine, joined, more)).toBe(text);
	});
});

it('보던 구간과 그 앞, 구간의 수와 차례, 덱의 모양이 그대로일 때만 화면을 그대로 둔다', () => {
	const kept = (joined: DeckJson, id: string | null = 'c') => leavesView(row('abcd'), joined, id);
	expect(kept(row('Abcd'))).toBe(true);
	expect(kept(row('abcD'))).toBe(true);
	expect(kept(row('abcd', { title: '새 제목' }))).toBe(true);
	for (const other of [row('abCd'), row('aBcd'), row('abcdx'), row('abc'), row('bacd'), row('abcd', { theme: 'dark' }), row('abcd', { pageFrame: true })]) {
		expect(kept(other)).toBe(false);
	}
	expect(kept(row('Abcd'), 'a')).toBe(false);
	expect(kept(row('Abcd'), null)).toBe(true);
});

it('다른 구간의 편집과 새 덱 설정·구역·모습을 합쳐 파일에 남긴다', () => {
	const base = row('ab');
	const theirs = row('ab', { language: 'en', footer: { date: '가을' }, firstPage: 2, runs: [{ id: 'r', name: '짧게', segments: ['b'] }] });
	theirs.segments[1].section = 'next';
	theirs.segments[1].links = [{ at: '/title', to: { segment: 'a' } }];
	theirs.segments[1].marks = [{ at: '/title', text: 'b', bold: true }];
	const mine = row('Ab');
	const merged = mergeDecks(base, mine, theirs);
	if (!merged) throw new Error('합치지 못했다');
	expect(JSON.parse(formatDeck(merged))).toEqual({ ...theirs, segments: [mine.segments[0], theirs.segments[1]] });
});

it('각자 다른 발표 구성을 편집한 경우 두 편집을 함께 남긴다', () => {
	const a = { id: 'one', name: '요약', segments: ['a'] };
	const b = { id: 'two', name: '상세', segments: ['a', 'b'] };
	const left = { ...a, name: '짧게' }, right = { ...b, segments: ['b', 'a'] };
	const base = row('ab', { runs: [a, b] });
	expect(mergeDecks(base, { ...base, runs: [left, b] }, { ...base, runs: [a, right] })?.runs).toEqual([left, right]);
	expect(mergeDecks(base, { ...base, runs: [left, b] }, { ...base, runs: [b] })).toBeNull();
});

it('구성을 고친 쪽의 순서에 다른 쪽이 나눈 두 조각을 함께 놓는다', () => {
	const run = { id: 'r', name: '요약', segments: ['a', 'b'] };
	const base = row('ab', { runs: [run] });
	const divided = deck([segment('a', 'a', { part: 'p', range: [0, 0.5] }), segment('new', 'a', { part: 'p', range: [0.5, 1] }), segment('b')],
		{ runs: [{ ...run, segments: ['a', 'new', 'b'] }] });
	const reordered = row('ab', { runs: [{ ...run, name: '강의', segments: ['b', 'a'] }] });
	for (const [mine, theirs] of [[divided, reordered], [reordered, divided]]) {
		expect(mergeDecks(base, mine, theirs)?.runs).toEqual([{ ...run, name: '강의', segments: ['b', 'a', 'new'] }]);
	}
});

it('한 허브가 강조하고 다른 허브가 같은 칸 앞에 글을 넣으면 바뀐 차례로 합친다', () => {
	const title = '15분 발표 뒤 15분 토론';
	const mark = { at: '/title', text: '15분', nth: 2, bold: true } as const;
	const base = deck([segment('a', title)]);
	const emphasis = deck([segment('a', title, { marks: [mark] })]);
	const changed = deck([segment('a', '15분 전 ' + title)]);
	const joined = deck([segment('a', '15분 전 ' + title, { marks: [{ ...mark, nth: 3 }] })]);
	expect(mergeDecks(base, emphasis, changed)).toEqual(joined);
	expect(mergeDecks(base, changed, emphasis)).toEqual(joined);
	expect(mergeDecks(base, emphasis, deck([segment('a', title, { marks: [{ ...mark, nth: 1 }] })]))).toBeNull();
});

it('강조하면서 구역을 옮기거나 제외한 슬라이드에 다른 허브가 글을 고쳐도 함께 합친다', () => {
	const mark = { at: '/title', text: '15분', bold: true } as const;
	const sections = [{ id: 'one', name: '도입' }, { id: 'two', name: '결과' }];
	const rows = (first: SegmentJson) => deck([first, segment('b', 'b', { section: 'one' }), segment('c', 'c', { section: 'two' })], { sections });
	const base = rows(segment('a', '15분 발표', { section: 'one' }));
	const edited = rows(segment('a', '15분 발표와 토론', { section: 'one' }));
	for (const moved of [{ section: 'two' }, { section: 'one', skip: true as const }]) {
		const styled = rows(segment('a', '15분 발표', { ...moved, marks: [mark] }));
		const joined = rows(segment('a', '15분 발표와 토론', { ...moved, marks: [mark] }));
		expect(mergeDecks(base, styled, edited)).toEqual(joined);
		expect(mergeDecks(base, edited, styled)).toEqual(joined);
	}
});

it.each([
	['15분 발표', '15분 15분 발표', '15분'],
	['100명', '1000명', '00']
])('강조한 %s 앞뒤의 같은 글을 구분할 수 없으면 양쪽 모두 충돌로 남긴다', (title, after, text) => {
	const base = deck([segment('a', title)]);
	const styled = deck([segment('a', title, { marks: [{ at: '/title', text, bold: true }] })]);
	const edited = deck([segment('a', after)]);
	expect(mergeDecks(base, styled, edited)).toBeNull();
	expect(mergeDecks(base, edited, styled)).toBeNull();
});

it('다른 창에서 강조한 글 앞뒤를 고친 단계가 있으면 옮기고 없거나 글을 지웠으면 묻는다', () => {
	const title = '발표 시간은 15분입니다';
	const mark = { at: '/title', text: '15분', bold: true } as const;
	const base = deck([segment('a', title)]);
	const styled = deck([segment('a', title, { marks: [mark] })]);
	const after = '새 ' + title + '요';
	const changed = deck([segment('a', after)]);
	const end = after.length - 1;
	const steps = [{ start: 0, end: 0, insert: '새 ' }, { start: end, end, insert: '요' }];
	expect(mergeDecks(base, changed, styled, () => steps)).toEqual(deck([segment('a', after, { marks: [mark] })]));
	expect(mergeDecks(base, changed, styled)).toBeNull();
	expect(mergeDecks(base, styled, changed)).toBeNull();
	const removed = deck([segment('a', title.replace('15분', ''))]);
	expect(mergeDecks(base, removed, styled, () => [{ start: 7, end: 10, insert: '' }])).toBeNull();
});

it('여러 자리를 고치는 두 창을 자동으로 합쳤다면 새 강조가 남는다', () => {
	let seed = 242;
	const random = (n: number) => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return seed % n;
	};
	const title = '발표 시간은 15분입니다';
	const base = deck([segment('a', title), segment('b'), segment('c')]);
	let joined = 0;
	for (let i = 0; i < 100; i++) {
		const words = title.replaceAll(' ', '');
		const text = words[random(words.length)];
		const mark = { at: '/title', text, bold: true } as const;
		const styled = deck([segment('a', title, { marks: [mark] }), segment('b', '밖' + i), segment('c')]);
		let after = title;
		const steps = Array.from({ length: 3 }, () => {
			const start = random(after.length + 1);
			const end = Math.min(start + random(3), after.length);
			const insert = ['', '새', '다른'][random(3)];
			after = after.slice(0, start) + insert + after.slice(end);
			return { start, end, insert };
		});
		const changed = deck([segment('a', after), segment('b'), segment('c', '안' + i)]);
		for (const result of [mergeDecks(base, changed, styled), mergeDecks(base, styled, changed), mergeDecks(base, changed, styled, () => steps)]) {
			if (!result) continue;
			joined++;
			expect(result.segments[0].marks?.some(mark => mark.bold)).toBe(true);
		}
	}
	expect(joined).toBeGreaterThan(0);
});
