/** 조상·라이브·실험의 덱에서 합치면 달라질 구간과 요청이 가리킬 구간을 공개 함수로 확인한다. */
import { describe, expect, it } from 'vitest';
import { deckChange, reviewPicture, mismatched, returnedNotes, returnTarget, sameReviewPicture, type DeckSides, type ReturnNote } from './experiment-changes.wire.ts';

type Deck = NonNullable<DeckSides['base']>;
type Segment = Deck['segments'][number];
const segment = (id: string, more: object = {}): Segment => ({ id, scene: 'title', props: { title: id }, beats: [], ...more });
const deck = (...segments: Segment[]): Deck => ({ title: '책', canvas: { w: 1280, h: 720 }, theme: 'plain', segments });
const [a, b, c] = ['a', 'b', 'c'].map((id) => segment(id));
const text = (id: string, title: string, more: object = {}) => segment(id, { props: { title }, ...more });
const none = { now: new Set<string>(), next: new Set<string>() };
const untouched = { scenes: none, themes: none };
/** 합치면 라이브와 달라지는 장면이나 테마와, 실험과 달라지는 것을 적는다. */
const touch = (kind: 'scenes' | 'themes', now: string[], next: string[] = []) => ({ ...untouched, [kind]: { now: new Set(now), next: new Set(next) } });

/** 옮긴 구간과 덱 설정을 고르는 일은 편집 슬라이스의 몫이라 여기서는 시험이 정한다. */
const compare = (sides: Partial<DeckSides>, touched = untouched, moved: string[] = [], settings: string[] = [], stray: string[] = []) => deckChange(
	{ id: 'book', files: { base: true, now: true, next: true }, base: null, now: null, next: null, ...sides }, touched,
	(before, after) => JSON.stringify(before) === JSON.stringify(after) ? { moved: [], settings: [] } : { moved, settings },
	new Set(stray)
);
const brief = (found: ReturnType<typeof compare>) => found?.segments.map(({ id, kind, causes, both }) => [id, kind, causes.join(), both]);

describe('바뀐 구간', () => {
	it('라이브에서만 바뀐 구간과 라이브에 같은 결과가 있는 구간은 싣지 않는다', () => {
		const base = deck(a, b);
		expect(compare({ base, now: deck(text('a', '라이브'), b), next: base })).toBeNull();
		expect(compare({ base, now: deck(text('a', '같은 글'), b), next: deck(text('a', '같은 글'), b) })).toBeNull();
		expect(brief(compare({ base, now: deck(text('a', '라이브'), b), next: deck(a, text('b', '실험')) })))
			.toEqual([['b', 'changed', 'props', false]]);
	});

	it('새 구간, 지운 구간, 옮긴 구간을 가르고 지운 구간은 라이브에서 있던 자리에 둔다', () => {
		const base = deck(a, b, c);
		const found = compare({ base, now: base, next: deck(c, a, segment('d')) }, untouched, ['c']);
		expect(brief(found)).toEqual([['c', 'moved', '', false], ['b', 'removed', '', false], ['d', 'added', '', false]]);
		expect(found?.segments.map(({ now, next }) => [now?.number ?? null, next?.number ?? null])).toEqual([[3, 1], [2, null], [null, 3]]);
	});

	it('정지 자리는 덱 전체에서 도착까지 센다', () => {
		const base = deck(segment('a', { beats: [{ at: 0.5 }, { at: 1 }] }), b);
		const [found] = compare({ base, now: base, next: deck(a, text('b', '새 글')) })?.segments.filter(({ id }) => id === 'b') ?? [];
		expect([found.now?.first, found.now?.count, found.next?.first, found.next?.count]).toEqual([3, 1, 1, 1]);
	});

	it.each([
		['props', { props: { title: '새 글' } }], ['scene', { scene: 'other' }], ['scene', { sceneVersion: 2 }], ['scene', { seed: 9 }],
		['adjust', { adjust: [{ at: '/props/title', size: 40 }] }], ['canvas', { canvas: { w: 1280, h: 800 } }],
		['beats', { beats: [{ at: 1 }] }], ['beats', { range: [0, 0.5] }], ['enter', { enter: { kind: 'cut' } }], ['enter', { part: '둘째' }],
		['source', { source: '출처' }], ['pageFrame', { pageFrame: false }], ['notes', { notes: '말할 것' }]
	])('%s 칸을 고치면 그 까닭만 적는다', (cause, more) => {
		const base = deck(a);
		expect(brief(compare({ base, now: base, next: deck({ ...a, ...more }) }))).toEqual([['a', 'changed', cause, false]]);
	});

	it('버전만 달라진 구간은 까닭이 버전 하나이고, 답에는 버전의 이름만 싣는다', () => {
		const used = { id: 'now', name: '지금 것', use: true };
		const kept = (notes: string) => ({ id: 'old', name: '옛것', scene: 'marker', props: {}, beats: [], notes });
		const versioned = (notes: string, more: object = {}) => deck(segment('a', { takes: [kept(notes), used], ...more }));
		const base = versioned('표식 하나');
		const found = compare({ base, now: base, next: versioned('표식 둘') });
		expect(brief(found)).toEqual([['a', 'changed', 'takes', false]]);
		expect(JSON.stringify(found)).not.toMatch(/표식|marker/);
		expect(found?.segments[0].next?.segment.takes).toEqual([{ id: 'old', name: '옛것' }, used]);
		expect(brief(compare({ base, now: base, next: versioned('표식 하나', { props: { title: '새 글' } }) }))).toEqual([['a', 'changed', 'props', false]]);
		expect(brief(compare({ base, now: base, next: versioned('표식 둘', { notes: '말' }) }))).toEqual([['a', 'changed', 'notes,takes', false]]);
	});

	it('멈춤점의 노트는 노트의 변경이다', () => {
		const base = deck(segment('a', { beats: [{ at: 1, notes: '앞' }] }));
		expect(brief(compare({ base, now: base, next: deck(segment('a', { beats: [{ at: 1, notes: '뒤' }] })) })))
			.toEqual([['a', 'changed', 'notes', false]]);
	});

	it('멈춤점은 그대로인데 노트만 다른 멈춤점으로 옮기면 노트의 변경이고, 라이브도 고쳤으면 막는다', () => {
		const base = deck(segment('a', { beats: [{ at: 0.5, notes: '말' }, { at: 1 }] }));
		const next = deck(segment('a', { beats: [{ at: 0.5 }, { at: 1, notes: '말' }] }));
		expect(brief(compare({ base, now: base, next }))).toEqual([['a', 'changed', 'notes', false]]);
		const now = deck({ ...base.segments[0], props: { title: '라이브' } });
		expect(brief(compare({ base, now, next }))).toEqual([['a', 'changed', 'notes', true]]);
	});

	it.each([
		['멈춤점의 자리를 옮겼다', [{ at: 0.6, notes: '말' }, { at: 1 }]],
		['노트가 없는 멈춤점을 지웠다', [{ at: 0.5, notes: '말' }]],
		['앞에 멈춤점을 더했다', [{ at: 0.2 }, { at: 0.5, notes: '말' }, { at: 1 }]]
	])('멈춤점과 함께 움직인 노트는 까닭에 덧붙이지 않는다: %s', (_, beats) => {
		const base = deck(segment('a', { beats: [{ at: 0.5, notes: '말' }, { at: 1 }] }));
		expect(brief(compare({ base, now: base, next: deck(segment('a', { beats })) }))).toEqual([['a', 'changed', 'beats', false]]);
	});

	it('장면 코드와 테마가 바뀌면 글이 그대로인 구간도 싣고, 그 장면을 쓰지 않는 구간은 뺀다', () => {
		const base = deck(a, segment('b', { scene: 'chart' }));
		expect(brief(compare({ base, now: base, next: base }, touch('scenes', ['chart']))))
			.toEqual([['b', 'changed', 'code', false]]);
		const themed = compare({ base, now: base, next: base }, touch('themes', ['plain']));
		expect(themed?.theme).toBe(true);
		expect(brief(themed)).toEqual([['a', 'changed', 'theme', false], ['b', 'changed', 'theme', false]]);
	});

	it('커밋에 묶은 장면을 쓰는 구간은 그 장면의 지금 코드를 고쳐도 그대로다', () => {
		const pinned = `chart@${'0a'.repeat(20)}`;
		const base = deck(a, segment('b', { scene: pinned }), segment('c', { scene: 'chart' }));
		// 라이브도 다르게 고쳤어도 묶은 장면의 그림은 정해져 있으므로 막지 않는다
		expect(brief(compare({ base, now: base, next: base }, touch('scenes', ['chart'], ['chart'])))).toEqual([['c', 'changed', 'code', true]]);
		// 어느 모습이 되는지는 합친 뒤의 이름으로 본다
		const freed = deck(a, segment('b', { scene: 'chart' }), segment('c', { scene: pinned }));
		expect(brief(compare({ base, now: base, next: freed }, touch('scenes', ['chart']))))
			.toEqual([['b', 'changed', 'scene,code', false], ['c', 'changed', 'scene', false]]);
	});

	it('장면 코드만 바뀐 구간을 라이브에서 지웠으면 합친 뒤에도 없으므로 뺀다', () => {
		expect(compare({ base: deck(a, b), now: deck(b), next: deck(a, b) }, touch('scenes', ['title']))
			?.segments.map(({ id }) => id)).toEqual(['b']);
	});
});

describe('양쪽에서 고친 구간', () => {
	const base = deck(a, b);
	it.each([
		['다르게 고쳤다', deck(text('a', '라이브'), b), deck(text('a', '실험'), b), true],
		['라이브에서 고친 구간을 지웠다', deck(text('a', '라이브'), b), deck(b), true],
		['라이브에서 지운 구간을 고쳤다', deck(b), deck(text('a', '실험'), b), true],
		['라이브는 그대로다', base, deck(text('a', '실험'), b), false]
	])('%s', (_, now, next, both) => {
		expect(compare({ base, now, next })?.segments.find(({ id }) => id === 'a')?.both).toBe(both);
	});

	it('같은 id의 새 구간을 다르게 더했다', () => {
		expect(brief(compare({ base, now: deck(a, b, text('c', '라이브')), next: deck(a, b, text('c', '실험')) })))
			.toEqual([['c', 'added', '', true]]);
	});
});

describe('양쪽에서 고친 장면 코드와 테마', () => {
	const base = deck(a, segment('b', { scene: 'chart' }), c);
	it('라이브도 다르게 고친 장면의 구간만 막고, 지운 구간과 다른 장면의 구간은 막지 않는다', () => {
		const next = deck(text('a', '실험'), base.segments[1]);
		expect(brief(compare({ base, now: base, next }, touch('scenes', ['title', 'chart'], ['title']))))
			.toEqual([['a', 'changed', 'props,code', true], ['b', 'changed', 'code', false], ['c', 'removed', '', false]]);
	});

	it('라이브도 다르게 고친 테마면 그 덱에 실린 구간을 모두 막는다', () => {
		expect(brief(compare({ base, now: base, next: base }, touch('themes', ['plain'], ['plain']))))
			.toEqual(['a', 'b', 'c'].map((id) => [id, 'changed', 'theme', true]));
	});
});

describe('병합한 덱과 화면에 보인 것', () => {
	const base = deck(a, b, c);
	const [d, live, trial] = [segment('d'), text('a', '라이브'), text('a', '실험')];
	it.each([
		['실험이 지운 구간이 라이브가 옮긴 자리에 남았다', deck(a, c, b), deck(a, c), deck(a, c, b), ['b']],
		['라이브가 지운 구간이 실험이 옮긴 자리에 되살아났다', deck(a, c), deck(a, c, b), deck(a, c, b), ['b']],
		['양쪽이 다르게 옮긴 구간이 두 번 들었다', deck(b, a, c), deck(a, c, b), deck(b, a, c, b), ['b']],
		['두 번 든 구간은 값이 같아도 어긋났다', base, deck(trial, b, c), deck(trial, trial, b, c), ['a']],
		['한쪽의 글과 다른 쪽의 노트가 섞였다', deck(a, segment('b', { notes: '라이브' }), c), deck(a, text('b', '실험'), c), deck(a, segment('b', { props: { title: '실험' }, notes: '라이브' }), c), ['b']],
		['더한 구간이 빠졌다', deck(a, b, c, d), deck(a, b, c, segment('e')), deck(a, b, c), ['d', 'e']],
		['어느 쪽에도 없던 구간이 생겼다', base, deck(trial, b, c), deck(trial, b, c, d), ['d']],
		['양쪽이 같은 값으로 고쳤다', deck(trial, b, c), deck(trial, c), deck(trial, c), []],
		['양쪽이 같은 구간을 지웠다', deck(a, c), deck(trial, c), deck(trial, c), []],
		['한쪽만 옮기고 다른 쪽은 다른 구간을 고쳤다', deck(live, b, c), deck(a, c, b), deck(live, c, b), []],
		['양쪽이 저마다 구간을 더했다', deck(a, b, c, d), deck(segment('e'), a, b, c), deck(segment('e'), a, b, c, d), []],
		['실험이 고친 것이 라이브에 이미 들어 있고 라이브가 더 고쳤다', deck(text('a', '실험', { notes: '라이브' }), b, c), deck(trial, b, c), deck(text('a', '실험', { notes: '라이브' }), b, c), []],
		['실험이 베껴 고친 구간만 남았다', deck(b, c), deck(a, trial, b, c), deck(trial, b, c), []],
		['실험이 베껴 고친 구간 대신 라이브가 지운 원본이 남았다', deck(b, c), deck(a, trial, b, c), deck(a, b, c), ['a']]
	])('%s', (_, now, next, merged, ids) => {
		expect([...mismatched({ base, now, next }, merged)].sort()).toEqual(ids);
	});

	it('실험이 옮기고 라이브가 지운 구간을 싣고 막는다', () => {
		const found = compare({ base, now: deck(a, c), next: deck(a, c, b) }, untouched, ['b'], [], ['b']);
		expect(found?.segments).toEqual([{
			id: 'b', kind: 'moved', moved: true, causes: [], both: true, behind: false, now: null, next: { number: 3, first: 2, count: 1, segment: b }
		}]);
	});

	it('실험이 지우거나 옮긴 구간이 어긋났으면 막는다', () => {
		expect(brief(compare({ base, now: deck(a, c, b), next: deck(a, c) }, untouched, [], [], ['b']))).toEqual([['b', 'removed', '', true]]);
		expect(brief(compare({ base, now: deck(b, a, c), next: deck(a, c, b) }, untouched, ['b'], [], ['b']))).toEqual([['b', 'moved', '', true]]);
	});

	it('실험이 손대지 않은 구간도 어긋났으면 바뀐 구간으로 싣는다', () => {
		expect(brief(compare({ base, now: deck(live, b, c, d), next: deck(a, text('b', '실험'), c) }, untouched, [], [], ['a', 'd'])))
			.toEqual([['a', 'changed', '', true], ['b', 'changed', 'props', false], ['d', 'changed', '', true]]);
	});
});

describe('라이브와 합친 결과', () => {
	const base = deck(a, b, c);
	const long = segment('a', { notes: '라이브', beats: [{ at: 0.5 }, { at: 1 }] });
	const row = (found: ReturnType<typeof compare>, key: string) => found?.segments.find(({ id }) => id === key);

	it.each([
		['라이브에 없고 합치면 생긴다', deck(a, b), deck(a, b, c), deck(a, b, c), [['c', 'added', '', false]]],
		['라이브에 있고 합치면 없어진다', base, deck(a, c), deck(a, c), [['b', 'removed', '', false]]],
		['까닭은 라이브와 합친 구간을 견준 것이다', deck(text('a', '함께'), b, c), deck(text('a', '함께', { notes: '말' }), b, c),
			deck(text('a', '함께', { notes: '말' }), b, c), [['a', 'changed', 'notes', false]]],
		['실험이 고친 것이 라이브에 이미 들어 있다', deck(text('a', '함께', { notes: '말' }), b, c), deck(text('a', '함께'), b, c),
			deck(text('a', '함께', { notes: '말' }), b, c), undefined],
		['라이브에만 있는 구간은 달라지지 않는다', deck(a, b, c, segment('d')), deck(a, text('b', '실험'), c), deck(a, text('b', '실험'), c, segment('d')),
			[['b', 'changed', 'props', false]]]
	])('%s', (_, now, next, merged, rows) => {
		expect(brief(compare({ base, now, next, merged }))).toEqual(rows);
	});

	it('장면과 테마는 합친 덱이 쓰는 것으로 본다', () => {
		const now = { ...deck(segment('a', { scene: 'chart' }), b), theme: 'dark' };
		const next = deck(a, b);
		expect(brief(compare({ base: next, now, next, merged: now }, touch('scenes', ['title'])))).toEqual([['b', 'changed', 'code', false]]);
		expect(compare({ base: next, now, next, merged: now }, touch('themes', ['plain']))).toBeNull();
		expect(compare({ base: next, now, next, merged: now }, touch('themes', ['dark']))).toMatchObject({ theme: true, segments: [{ behind: true }, { behind: true }] });
	});

	it('같은 id가 여럿이면 합친 구간과 같은 것을 실제 자리에서 고른다', () => {
		const next = deck(long, b, text('a', '베낀 구간'), c);
		expect(compare({ base: deck(long, b, c), now: deck(b, c), next, merged: deck(b, text('a', '베낀 구간'), c) })?.segments)
			.toMatchObject([{ id: 'a', kind: 'added', both: false, behind: false, now: null, next: { number: 3, first: 4, segment: text('a', '베낀 구간') } }]);
	});

	it('실험의 그림에 라이브의 수정이 없으면 behind다', () => {
		const [now, next] = [deck(long, b, c), deck(b, a, c)];
		const sides = { base, now, next, merged: deck(b, long, c) };
		expect(row(compare(sides, untouched, ['a']), 'a')).toMatchObject({ kind: 'moved', both: false, behind: true, next: { number: 2 } });
		expect(row(compare({ ...sides, now: base, merged: next }, untouched, ['a']), 'a')).toMatchObject({ kind: 'moved', behind: false });

		const edited = deck(text('a', '실험'), b, c);
		const behind = (merged: Deck, touched = untouched) => row(compare({ base, now: base, next: edited, merged }, touched), 'a')?.behind;
		expect(behind(edited)).toBe(false);
		expect(behind(edited, touch('scenes', [], ['title']))).toBe(true);
		expect(behind(edited, touch('scenes', [], ['chart']))).toBe(false);
		expect(behind(edited, touch('themes', [], ['plain']))).toBe(true);
		expect(behind({ ...edited, theme: 'dark' })).toBe(true);
		expect(behind({ ...edited, canvas: { w: 1280, h: 800 } })).toBe(true);
		expect(behind({ ...edited, title: '라이브의 제목' })).toBe(false);
	});

	it('합친 결과를 모르면 실험이 손대지 않은 값과 라이브만 고친 장면과 설정으로 behind를 정한다', () => {
		const sides = { base, now: deck(long, b, c), next: deck(b, a, c) };
		expect(row(compare(sides, untouched, ['a']), 'a')).toMatchObject({ kind: 'moved', both: false, behind: true });
		const next = deck(text('a', '실험'), b, c);
		expect(row(compare({ base, now: base, next }), 'a')?.behind).toBe(false);
		expect(row(compare({ base, now: base, next }, touch('scenes', [], ['title'])), 'a')?.behind).toBe(true);
		expect(row(compare({ base, now: { ...base, theme: 'dark' }, next }), 'a')?.behind).toBe(true);
		expect(row(compare({ base, now: base, next: { ...next, theme: 'dark' } }), 'a')?.behind).toBe(false);
	});

	it('어긋난 구간과 지운 구간은 behind가 아니다', () => {
		const sides = { base, now: deck(long, b, c), next: deck(a, c), merged: deck(long, c) };
		expect(row(compare(sides, touch('themes', [], ['plain'])), 'b')).toMatchObject({ kind: 'removed', behind: false });
		expect(row(compare({ base, now: deck(long, b, c), next: deck(b, a, c), merged: deck(long, b, a, c) }, untouched, ['a'], [], ['a']), 'a'))
			.toMatchObject({ both: true, behind: false });
	});
});

describe('덱', () => {
	it('새 덱과 지운 덱, 설정만 바뀐 덱을 가른다', () => {
		expect(compare({ files: { base: false, now: false, next: true }, next: deck(a) })).toMatchObject({ kind: 'added', canvas: { now: null } });
		expect(compare({ files: { base: true, now: true, next: false }, base: deck(a), now: deck(a) }))
			.toMatchObject({ kind: 'removed', canvas: { next: null }, segments: [{ kind: 'removed', both: false }] });
		expect(compare({ base: deck(a), now: deck(a), next: { ...deck(a), title: '새 책' } }, untouched, [], ['title']))
			.toMatchObject({ kind: 'changed', title: '새 책', settings: ['title'], segments: [] });
	});

	it('양쪽에서 다르게 고친 덱 설정만 막는다', () => {
		const base = deck(a);
		const next = { ...base, title: '실험' };
		const both = (now: Deck, trial: Deck, settings: string[]) => compare({ base, now, next: trial }, untouched, [], settings)?.both;
		expect(both({ ...base, title: '라이브' }, next, ['title'])).toBe(true);
		expect(both({ ...base, theme: 'dark' }, next, ['title'])).toBe(false);
		expect(both(base, next, ['title'])).toBe(false);
		expect(both({ ...base, title: '라이브' }, { ...base, theme: 'dark' }, ['theme'])).toBe(false);
	});

	it('합친 설정이 한쪽의 것 그대로면 두고, 두 값이 섞였으면 막는다', () => {
		const base = deck(a);
		const typed = (scale: number, weight: number) => ({ ...base, type: { scale, weight } });
		const both = (now: Deck, next: Deck, merged: Deck) => compare({ base: typed(1, 400), now, next, merged }, untouched, [], ['type'])?.both;
		expect(both(typed(1.2, 400), typed(1, 600), typed(1.2, 600))).toBe(true);
		expect(both(typed(1, 400), typed(1, 600), typed(1, 600))).toBe(false);
		expect(compare({ base: typed(1, 400), now: typed(1.2, 600), next: typed(1.2, 400), merged: typed(1.2, 600) })).toBeNull();
	});

	it('실험의 덱을 읽을 수 없으면 구간 없이 싣고, 라이브의 덱을 읽을 수 없으면 앞 화면 없이 싣는다', () => {
		expect(compare({ base: deck(a), now: deck(a) }))
			.toEqual({ id: 'book', kind: 'changed', title: '책', canvas: { now: { w: 1280, h: 720 }, next: null }, settings: [], theme: false, both: false, segments: [] });
		expect(brief(compare({ next: deck(a) }))).toEqual([['a', 'added', '', false]]);
	});
});

describe('돌려보낼 곳', () => {
	const note = (id: string, beat: number | null = null): ReturnNote => ({ deck: 'book', segment: id, beat, text: '고쳐 주세요' });
	it('있는 구간은 그대로, 지워진 구간은 앞 구간을, 앞이 없으면 뒤 구간을 가리킨다', () => {
		expect(returnTarget(note('b'), deck(a, b), [])?.target).toEqual({ segment: 'b' });
		expect(returnTarget(note('b'), deck(a, c), [deck(a, b, c)])).toMatchObject({ target: { segment: 'a' }, lost: { id: 'b' } });
		expect(returnTarget(note('a'), deck(c), [null, deck(a, b, c)])?.target).toEqual({ segment: 'c' });
		expect(returnTarget(note('a'), deck(segment('z')), [deck(a, b)])).toBeNull();
		expect(returnTarget(note('x'), deck(a), [deck(a, b)])).toBeNull();
	});

	it('멈춤점이 그대로면 그 멈춤점을, 없어졌으면 도착을 가리킨다', () => {
		const next = deck(segment('a', { beats: [{ at: 0.5 }, { at: 1 }] }));
		expect(returnTarget(note('a', 0.5), next, [])).toEqual({ target: { segment: 'a', beat: 0.5 }, lost: null, arrival: false });
		expect(returnTarget(note('a', 0.4), next, [])).toEqual({ target: { segment: 'a' }, lost: null, arrival: true });
	});

	it('요청은 1개에서 50개까지 받고 모르는 칸과 빈 글은 거절한다', () => {
		expect(returnedNotes({ notes: [note('a')] })).toEqual([note('a')]);
		for (const notes of [[], Array.from({ length: 51 }, () => note('a')), [{ ...note('a'), text: ' ' }], [{ ...note('a'), region: {} }],
			[{ ...note('a'), beat: 0 }], [{ ...note('a'), deck: '../book' }]]) expect(returnedNotes({ notes }), JSON.stringify(notes).slice(0, 80)).toBeNull();
	});
});

describe('비교 그림에 남긴 고칠 점', () => {
	const region = { x: 40, y: 32, w: 50, h: 20 };
	const mark = { n: 1, region, object: { name: '제목', from: '/title', data: { 글: 'a' } } };
	const marks = [mark];
	const reference = { segment: 'a', revision: 'b'.repeat(40), canvas: { w: 1280, h: 720 }, marks: [{ n: 2, region }] };
	const point = { deck: 'book', segment: 'a', beat: 0.5, text: '①을 ②처럼', marks, revision: 'a'.repeat(40), generation: 'a'.repeat(16),
		reference: { ...reference, generation: 'b'.repeat(16) } };

	it('노트와 쓰지 않는 버전은 빼고, 덱의 그림 설정은 견준다', () => {
		const first = segment('a', { beats: [{ at: 0.5 }] });
		const written = segment('a', { notes: '도착', beats: [{ at: 0.5, notes: '멈춤' }], takes: [{ id: 'old', name: '이전' }] });
		const original = deck(first, b, c);
		expect(sameReviewPicture('a', original, deck(written, b, c))).toBe(true);
		for (const change of [{ theme: 'other' }, { canvas: { w: 1280, h: 800 } }, { type: { scale: 1.25 } }, { pageFrame: true }]) {
			expect(sameReviewPicture('a', original, { ...original, ...change })).toBe(false);
		}
		expect(sameReviewPicture('missing', original, original)).toBe(false);
	});

	it('쪽 틀에 보이는 자기 번호와 출처를 견주고 뒤에 장을 더하거나 뺀 것은 넘긴다', () => {
		const numbered = (...parts: Segment[]) => ({ ...deck(...parts), pageFrame: true });
		const page = segment('b', { source: '출처' });
		const original = numbered(a, page, c);
		expect(sameReviewPicture('b', original, numbered(a, page, c, segment('d')))).toBe(true);
		expect(sameReviewPicture('b', original, numbered(a, page))).toBe(true);
		expect(sameReviewPicture('b', original, numbered(segment('d', { pageFrame: false }), a, page, c))).toBe(false);
		expect(sameReviewPicture('b', original, numbered(page, a, c))).toBe(false);
		expect(sameReviewPicture('b', original, numbered(a, b, c))).toBe(false);
	});

	it('덱이나 구간에서 쪽 틀을 껐으면 앞에 장을 끼워도 같고 본문이 달라지면 다르다', () => {
		for (const settings of [{}, { pageFrame: false }, { pageFrame: true }]) {
			const frame = settings.pageFrame ? { pageFrame: false } : {};
			const page = segment('b', frame);
			const original = { ...deck(page), ...settings };
			expect(sameReviewPicture('b', original, { ...deck(a, page), ...settings })).toBe(true);
			expect(sameReviewPicture('b', original, { ...deck(text('b', '새 글', frame)), ...settings })).toBe(false);
		}
	});

	it('들어오는 전환을 고치면 바뀐 까닭에는 남고 정지 그림은 같다', () => {
		const first = segment('a', { part: '장', beats: [{ at: 0.5, dur: 740 }] });
		const page = { part: '장', range: [0.5, 1], beats: [{ at: 1, dur: 380 }] };
		const base = deck(first, segment('b', page));
		for (const kind of ['cut', 'fade', 'cross', 'push', 'zoom', 'morph', 'continue']) {
			const enter = kind === 'cut' ? { kind } : { kind, dur: 1250, ease: 'ease-in-out' };
			const next = deck(first, segment('b', { ...page, enter }));
			expect(brief(compare({ base, now: base, next }))).toEqual([['b', 'changed', 'enter', false]]);
			expect(sameReviewPicture('b', base, next), kind).toBe(true);
		}
	});

	it('같은 part의 앞 구간에서 멈춤점까지 움직인 시간이 달라지면 정지 그림도 달라진다', () => {
		const first = segment('a', { part: '장', beats: [{ at: 0.5, dur: 740 }] });
		const page = segment('b', { part: '장', enter: { kind: 'continue' } });
		const base = deck(first, page);
		const longer = segment('a', { part: '장', beats: [{ at: 0.5, dur: 900 }] });
		expect(sameReviewPicture('b', base, deck(longer, page))).toBe(false);
		expect(sameReviewPicture('b', base, deck({ ...first, part: '다른 장' }, page))).toBe(false);
		expect(sameReviewPicture('b', base, deck(first, { ...longer, id: 'c', part: '다른 장' }, page))).toBe(true);
		expect(sameReviewPicture('b', base, deck(first, page, { ...longer, id: 'c' }))).toBe(true);
		const split = segment('a', { part: '장', scene: 'other', enter: { kind: 'fade' }, beats: [{ at: 0.2, dur: 340 }, { at: 0.5, dur: 400 }] });
		expect(sameReviewPicture('b', base, deck(split, page))).toBe(true);
		expect(sameReviewPicture('b', deck(first, b), deck(longer, b))).toBe(true);
	});

	it('길이를 생략한 앞 멈춤점은 장면의 기본 길이를 쓴 횟수로 견준다', () => {
		const first = segment('a', { part: '장', beats: [{ at: 0.5 }] });
		const page = segment('b', { part: '장' });
		const base = deck(first, page);
		expect(sameReviewPicture('b', base, deck({ ...first, scene: 'other' }, page))).toBe(false);
		expect(sameReviewPicture('b', base, deck({ ...first, beats: [{ at: 0.25 }, { at: 0.5 }] }, page))).toBe(false);
		expect(sameReviewPicture('b', base, deck({ ...first, beats: [{ at: 1 }] }, page))).toBe(true);
	});

	it('실험의 번호와 라이브의 참고 번호를 각자 보존하고 검증용 판만 뗀다', () => {
		expect(returnedNotes({ notes: [point] })).toEqual([point]);
		expect(returnTarget(point, deck(segment('a', { beats: [{ at: 0.5 }] })), [])?.target)
			.toEqual({ segment: 'a', beat: 0.5, marks, reference });
	});

	it('표시가 있는 글은 없어진 멈춤점이나 구간에서 이웃으로 옮기지 않는다', () => {
		expect(returnTarget(point, deck(a), [])).toBeNull();
		expect(returnTarget(point, deck(b), [deck(a, b)])).toBeNull();
	});

	it('어느 쪽이든 번호가 겹치거나 본문에 없거나 모르는 칸이 숨어 있으면 전부 거절한다', () => {
		for (const n of Array.from({ length: 23 }, (_, i) => i - 1)) {
			const text = point.text + String.fromCodePoint(0x245f + n);
			const input = { ...point, text, reference: { ...point.reference, marks: [{ region, n }] } };
			expect(returnedNotes({ notes: [input] }) !== null, '번호 ' + n).toBe(n >= 2 && n <= 20);
		}
		for (const bad of [{ marks: [] }, { revision: 'HEAD' }, { generation: '' }, { text: '①만' }, { marks: [{ ...mark, extra: true }] },
			{ marks: [{ ...mark, region: { ...region, other: true } }] }, { reference: { ...point.reference, segment: 'b' } }]) {
			expect(returnedNotes({ notes: [point, { ...point, ...bad }] })).toBeNull();
		}
	});
});

it('바닥글도 첫 쪽 번호도 없는 덱은 라이브에 장이 늘어 번호가 밀려도 뒤처졌다고 하지 않는다', () => {
	const base = { ...deck(a, segment('b')), pageFrame: true };
	const now = { ...base, segments: [segment('new'), ...base.segments] };
	const next = { ...base, segments: [a, text('b', '새 글')] };
	const merged = { ...next, segments: [segment('new'), ...next.segments] };
	expect(compare({ base, now, next, merged })?.segments.map(({ id, behind }) => [id, behind])).toEqual([['b', false]]);
	const numbered = [base, now, next, merged].map((side) => ({ ...side, firstPage: 11 }));
	expect(compare({ base: numbered[0], now: numbered[1], next: numbered[2], merged: numbered[3] })?.segments.map(({ behind }) => behind)).toEqual([true]);
});

it('그림 식별값과 실험의 뒤처짐은 표시하는 바닥글·날짜·번호만 따른다', () => {
	const base = { ...deck(a, segment('b', { pageFrame: false })), pageFrame: true };
	const next = { ...base, segments: [text('a', '새 글'), text('b', '새 글', { pageFrame: false })] };
	expect(reviewPicture(base, 0)).toBe('{"content":{"beats":[],"props":{"title":"a"},"scene":"title"},"id":"a","page":1,"settings":{"canvas":{"h":720,"w":1280},"pageFrame":true,"theme":"plain"}}');
	for (const change of [{ firstPage: 11 }, { footer: { text: '강의' } }, { footer: { date: '12월' } }]) {
		const now = { ...base, ...change };
		expect(sameReviewPicture('a', base, now)).toBe(false);
		expect(sameReviewPicture('b', base, now)).toBe(true);
		for (const merged of [undefined, { ...next, ...change }]) {
			expect(compare({ base, now, next, merged })?.segments.map(row => row.behind)).toEqual([true, false]);
		}
	}
});
