/** 여러 구간을 한 구간의 버전으로 합치고, 버전 하나를 구간으로 꺼내는 규칙을 본다. 뒤쪽 시험은 덱을 무작위로 지어 모습이 사라지지 않는지 본다. */
import { describe, expect, it } from 'vitest';
import { applyEdit, type EditJson } from './edit.client.ts';
import { formatDeck, type DeckJson, type KeptTakeJson, type LookJson, type SegmentJson, type TakeJson } from './format.wire.ts';
import type { SceneMetaJson } from './ports.ts';
import { mergeSegments, splitId, splitTake } from './take-merge.client.ts';
import { lookOf, usedId } from './takes.client.ts';

const THEN = 'a'.repeat(40);
const NOW = 'b'.repeat(40);
const TODAY = '2026-12-27';

const look = (title: string, more: Partial<LookJson> = {}): LookJson =>
	({ scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [], ...more });
const plain = (id: string, more: Partial<SegmentJson> = {}): SegmentJson => ({ id, ...look('글 ' + id), ...more });
const used = (id: string, name: string, more: Partial<Omit<KeptTakeJson, 'use'>> = {}): TakeJson => ({ id, name, ...more, use: true });
const kept = (id: string, name: string, title: string, more: Partial<KeptTakeJson> = {}): KeptTakeJson => ({ id, name, ...look(title), ...more });

const merged = (segments: readonly SegmentJson[], into: string, ids: readonly string[]): SegmentJson[] => {
	const next = mergeSegments(segments, into, ids, TODAY, () => NOW);
	if ('refused' in next) throw new Error(JSON.stringify(next));
	return next;
};
const split = (segments: readonly SegmentJson[], id: string, take: string, newId: string): SegmentJson[] => {
	const next = splitTake(segments, id, take, newId, ({ scene }) => scene);
	if ('refused' in next) throw new Error(JSON.stringify(next));
	return next;
};

describe('여러 구간을 버전으로 합치기', () => {
	it('남는 구간의 자리와 모습은 그대로이고, 나머지는 덱 차례의 버전이 되어 목록에서 빠진다', () => {
		const deck = [
			plain('cover'), plain('a', { notes: '노트 a', enter: { kind: 'fade' } }),
			plain('b', {
				notes: '노트 b', source: '출처', beats: [{ at: 0.4 }], enter: { kind: 'crossfade' }, range: [0, 0.5], pageFrame: false
			}), plain('c'), plain('end')
		];
		const next = merged(deck, 'a', ['a', 'b', 'c']);
		expect(next.map(({ id }) => id)).toEqual(['cover', 'a', 'end']);
		expect(next[1]).toEqual({
			...deck[1],
			takes: [
				{ id: 'a', name: '버전 1', made: TODAY, use: true },
				{
					id: 'b', name: '버전 2', made: TODAY, at: NOW, scene: 'title', sceneVersion: 1, seed: 1, props: { title: '글 b' },
					range: [0, 0.5], beats: [{ at: 0.4 }], enter: { kind: 'crossfade' }, notes: '노트 b', source: '출처', pageFrame: false
				},
				{ id: 'c', name: '버전 3', made: TODAY, at: NOW, scene: 'title', sceneVersion: 1, seed: 1, props: { title: '글 c' }, beats: [] }
			]
		});
		expect(next[0]).toBe(deck[0]);
	});

	it('떨어진 구간도 합치고, 남는 구간이 뒤에 있어도 버전의 차례는 덱 차례다', () => {
		const next = merged([plain('a'), plain('b'), plain('c')], 'c', ['c', 'a']);
		expect(next.map(({ id }) => id)).toEqual(['b', 'c']);
		expect(next[1].takes).toMatchObject([{ id: 'a', name: '버전 1' }, { id: 'c', name: '버전 2', use: true }]);
	});

	it('이미 버전이 있는 구간은 그 버전까지 펼치고, 붙은 번호만 화면의 차례로 다시 매긴다', () => {
		const a = plain('a', { takes: [kept('a1', '버전 1', '옛 a', { at: THEN, why: '메모' }), used('a', '버전 3')] });
		const b = plain('b', { takes: [used('b', '큰 지도', { made: '2026-12-20', why: '크다' }), kept('b2', '버전 2', '옛 b')] });
		const [one] = merged([a, b], 'a', ['a', 'b']);
		expect(one.takes).toEqual([
			{ id: 'a1', name: '버전 1', why: '메모', at: THEN, ...look('옛 a') },
			{ id: 'a', name: '버전 2', use: true },
			{ id: 'b', name: '큰 지도', made: '2026-12-20', why: '크다', at: NOW, ...lookOf(b) },
			{ id: 'b2', name: '버전 4', ...look('옛 b') }
		]);
	});

	it('번호처럼 보여도 사람이 지은 이름은 둔다', () => {
		const a = plain('a', { takes: [used('a', '버전 2026'), kept('a1', '버전 01', '옛 a')] });
		expect(merged([a, plain('b')], 'a', ['a', 'b'])[0].takes?.map(({ name }) => name)).toEqual(['버전 2026', '버전 01', '버전 3']);
	});

	it('물러난 모습마다 제 장면의 커밋을 적는다', () => {
		const next = mergeSegments([plain('a'), plain('b'), plain('c')], 'a', ['b', 'c'], TODAY, ({ id }) => id === 'b' ? NOW : THEN);
		if ('refused' in next) throw new Error('합치지 못했다');
		expect(next[0].takes).toMatchObject([{ id: 'a' }, { id: 'b', at: NOW }, { id: 'c', at: THEN }]);
	});

	it('겹치는 버전 id는 합쳐지는 쪽만 새로 짓는다', () => {
		const a = plain('a', { takes: [kept('v1', '버전 1', '옛 a'), used('v2', '버전 2')] });
		const b = plain('b', { takes: [kept('v1', '버전 1', '옛 b'), used('v2', '버전 2')] });
		const [one] = merged([b, a], 'a', ['a', 'b']);
		expect(one.takes?.map(({ id }) => id)).toEqual(['b-v1', 'b-v2', 'v1', 'v2']);
		expect(usedId(one)).toBe('v2');
		// 지은 id가 또 겹쳐도 다른 id가 된다
		const c = plain('c', { takes: [kept('a-v1', '버전 1', '옛 c'), used('v1', '버전 2')] });
		const [two] = merged([a, c], 'c', ['a', 'c']);
		expect(new Set(two.takes?.map(({ id }) => id)).size).toBe(4);
		expect(usedId(two)).toBe('v1');
	});

	it('목록이 없던 구간이 적어 둔 버전 id를 지킨다', () => {
		const [one] = merged([plain('a', { take: 'x' }), plain('b', { take: 'y' })], 'a', ['a', 'b']);
		expect(one).not.toHaveProperty('take');
		expect(one.takes?.map(({ id }) => id)).toEqual(['x', 'y']);
	});

	it('밖의 구간과 맺은 짝은 남기고, 서로 짝이던 버전은 한 구간에 함께 있을 수 없어 푼다', () => {
		const a = plain('a', { takes: [kept('a1', '버전 1', '옛 a', { pair: 'p1' }), used('a', '버전 2', { pair: 'p2' })] });
		const b = plain('b', { takes: [kept('b1', '버전 1', '옛 b', { pair: 'p1' }), used('b', '버전 2', { pair: 'p2' })] });
		const c = plain('c', { takes: [kept('c1', '버전 1', '옛 c', { pair: 'p1' }), used('c', '버전 2')] });
		const [one, other] = merged([b, a, c], 'a', ['a', 'b']);
		// p1은 c와도 맺었으므로 남는 구간의 버전에 남고, p2는 a와 b뿐이라 사라진다
		expect(one.takes?.map(({ id, pair }) => [id, pair])).toEqual([['b1', undefined], ['b', undefined], ['a1', 'p1'], ['a', undefined]]);
		expect(one.takes?.every((take) => !('pair' in take) || take.pair !== undefined)).toBe(true);
		expect(other).toBe(c);
	});

	it('커밋에 묶인 장면이나 커밋을 모르는 모습에는 at을 적지 않는다', () => {
		const pinned = plain('b', { scene: 'title@' + THEN });
		const [one] = merged([plain('a'), pinned], 'a', ['a', 'b']);
		expect(one.takes?.[1]).toMatchObject({ scene: 'title@' + THEN });
		expect(one.takes?.[1]).not.toHaveProperty('at');
		const unknown = mergeSegments([plain('a'), plain('b')], 'a', ['a', 'b'], TODAY, () => null);
		if ('refused' in unknown) throw new Error('합치지 못했다');
		expect(unknown[0].takes?.[1]).not.toHaveProperty('at');
	});

	it('이어진 구간이 섞였거나, 없는 구간이거나, 둘보다 적으면 아무것도 바꾸지 않는다', () => {
		const deck = [plain('a'), plain('b', { part: 'p' }), plain('c')];
		expect(mergeSegments(deck, 'a', ['a', 'b', 'c'], TODAY, () => NOW)).toEqual({ refused: 'linked', segment: 'b' });
		expect(mergeSegments(deck, 'a', ['a', 'd'], TODAY, () => NOW)).toEqual({ refused: 'gone', segment: 'd' });
		expect(mergeSegments(deck, 'd', ['a', 'c'], TODAY, () => NOW)).toEqual({ refused: 'gone', segment: 'd' });
		expect(mergeSegments(deck, 'a', ['a', 'a'], TODAY, () => NOW)).toEqual({ refused: 'few', segment: 'a' });
	});
});

describe('버전 하나를 구간으로 꺼내기', () => {
	const home = plain('a', { takes: [used('a', '버전 1'), kept('b', '버전 2', '꺼낼 글', { notes: '노트 b', at: THEN, pair: 'p' }), kept('c', '버전 3', '셋')] });

	it('그 모습의 구간이 바로 뒤에 서고, 원래 자리에서는 그 버전이 빠진다', () => {
		const end = plain('end');
		expect(split([home, end], 'a', 'b', 'b')).toEqual([
			{ ...home, takes: [home.takes?.[0], home.takes?.[2]] }, { id: 'b', ...look('꺼낼 글', { notes: '노트 b' }) }, end
		]);
	});

	it('구간의 id가 버전의 id와 다르면 버전의 id를 적고, 하나만 남은 자리는 목록이 없는 구간이 된다', () => {
		const two = plain('a', { takes: [used('x', '버전 1'), kept('b', '버전 2', '꺼낼 글')] });
		expect(split([two], 'a', 'b', 'new')).toEqual([{ ...plain('a'), take: 'x' }, { id: 'new', ...look('꺼낼 글'), take: 'b' }]);
	});

	it('다른 구간이 같은 버전 id를 써도 그 id의 구간이 없으면 합치기 앞의 구간 id로 돌아간다', () => {
		const fresh = () => 'new';
		expect(splitId([home, plain('c', { take: 'b' })], 'b', fresh)).toBe('b');
		expect(splitId([home, plain('b')], 'b', fresh)).toBe('new');
	});

	it('쓰는 버전, 그릴 수 없는 버전, 없는 버전, 이미 있는 구간 id는 거절한다', () => {
		const deck = [home, plain('b')];
		const drawn = ({ scene }: { scene: string }) => scene;
		expect(splitTake(deck, 'a', 'a', 'new', drawn)).toEqual({ refused: 'in-use', segment: 'a' });
		expect(splitTake(deck, 'a', 'b', 'new', () => null)).toEqual({ refused: 'undrawable', segment: 'a' });
		expect(splitTake(deck, 'a', 'z', 'new', drawn)).toEqual({ refused: 'gone', segment: 'a' });
		expect(splitTake(deck, 'z', 'b', 'new', drawn)).toEqual({ refused: 'gone', segment: 'z' });
		expect(splitTake(deck, 'a', 'b', 'b', drawn)).toEqual({ refused: 'repeated', segment: 'b' });
	});
});

describe('편집 연산', () => {
	const scene: SceneMetaJson = {
		id: 'title', name: '제목', version: 1, kind: 'slide', continuable: false,
		fields: { title: { kind: 'text', label: '제목', description: null } }, anchors: [], beats: [0.5, 1], beatDur: 700, variantOf: null
	};
	const deckOf = (segments: SegmentJson[]): DeckJson => ({ v: 1, id: 'deck', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'day', segments });
	const apply = (from: DeckJson, op: EditJson): DeckJson => {
		const done = applyEdit(from, op, { scenes: [scene] });
		if (!done.ok) throw new Error(JSON.stringify(done.errors));
		const back = applyEdit(done.deck, done.inverse, { scenes: [scene] });
		expect(back.ok && formatDeck(back.deck)).toBe(formatDeck(from));
		return done.deck;
	};

	it('합친 장은 남은 장의 자리 하나로 이어지고 버전을 꺼낼 때 새로 넣지 않는다', () => {
		const runs = [['b', 'c'], ['b', 'c', 'a']].map((segments, index) => ({ id: String(index), name: '발표', segments }));
		const deck = { ...deckOf([plain('a'), plain('b'), plain('c')]), runs };
		const merged = apply(deck, { kind: 'mergeTakes', id: 'a', ids: ['a', 'b'], made: TODAY, commit: null });
		expect(merged.runs?.map(run => run.segments)).toEqual([['a', 'c'], ['c', 'a']]);
		expect(apply(merged, { kind: 'splitTake', id: 'a', take: 'b', newId: 'b', drawn: { title: 'title' } }).runs).toEqual(merged.runs);
	});

	it('합치기와 꺼내기가 한 번씩 되돌아가고, 꺼내면 합치기 앞의 구간이 돌아온다', () => {
		// b는 모습이 가질 수 있는 칸을 모두 갖는다
		const deck = deckOf([plain('a'), plain('b', {
			range: [0, 0.5], beats: [{ at: 0.4 }], enter: { kind: 'crossfade' }, notes: '노트 b', source: '출처 b', pageFrame: false,
			canvas: { w: 1280, h: 800, fit: 'redraw' }, adjust: [{ at: '/title', size: 40, move: [8, -4] }]
		}), plain('c')]);
		const one = apply(deck, { kind: 'mergeTakes', id: 'a', ids: ['a', 'b', 'c'], made: TODAY, commit: null });
		expect(one.segments).toHaveLength(1);
		const two = apply(one, { kind: 'splitTake', id: 'a', take: 'c', newId: 'c', drawn: { title: 'title' } });
		const three = apply(two, { kind: 'splitTake', id: 'a', take: 'b', newId: 'b', drawn: { title: 'title' } });
		expect(formatDeck(three)).toBe(formatDeck(deck));
	});

	it('하지 못하면 화면의 말로 까닭을 준다', () => {
		const deck = deckOf([plain('a'), plain('b', { part: 'p' })]);
		const refusal = (op: EditJson) => {
			const done = applyEdit(deck, op, { scenes: [scene] });
			return done.ok ? null : done.errors[0]?.message;
		};
		expect(refusal({ kind: 'mergeTakes', id: 'a', ids: ['a', 'b'], made: TODAY, commit: null }))
			.toBe('2번은 이어진 슬라이드라 버전으로 합칠 수 없습니다. 먼저 연결을 끊으세요.');
		expect(refusal({ kind: 'mergeTakes', id: 'a', ids: ['a', 'x'], made: TODAY, commit: null })).toContain('그 슬라이드가 없습니다');
		expect(refusal({ kind: 'splitTake', id: 'a', take: 'x', newId: 'n', drawn: {} })).toContain('그 버전이 없습니다');
	});
});

/** 씨앗이 같으면 같은 차례를 준다 */
function dice(seed: number) {
	let state = seed;
	return (sides: number) => {
		state = (state * 1103515245 + 12345) % 2147483648;
		return Math.floor(state / 2147483648 * sides);
	};
}

describe('무작위 덱', () => {
	const words = ['v1', 'v2', 'x', 'a', 'b'];
	it('합친 뒤에도 모든 모습이 한 번씩 남고, 버전 id와 짝이 한 구간 안에서 겹치지 않는다', () => {
		for (let seed = 1; seed <= 300; seed++) {
			const roll = dice(seed);
			const segments = Array.from({ length: 3 + roll(4) }, (_, at): SegmentJson => {
				const id = `s${at}`;
				const count = roll(4);
				if (count < 2) return plain(id, roll(2) ? { take: words[roll(5)] } : {});
				const now = roll(count);
				const ids = words.slice(roll(3)).slice(0, count);
				const takes = ids.map((take, index): TakeJson => {
					const name = roll(2) ? `버전 ${roll(5) + 1}` : '이름';
					// 한 구간 안의 짝은 서로 다르다
					const pair = roll(2) ? { pair: `p${index}` } : {};
					return index === now % ids.length ? used(take, name, pair) : kept(take, name, `${id} ${take}`, pair);
				});
				return plain(id, takes.length > 1 ? { takes } : {});
			});
			const ids = segments.filter(() => roll(2)).map(({ id }) => id);
			const into = ids[roll(ids.length || 1)];
			if (ids.length < 2 || into === undefined) continue;
			const titles = (rows: readonly SegmentJson[]) => rows.flatMap((row) =>
				(row.takes ?? [{ use: true as const }]).map((take) => take.use ? row.props.title : 'props' in take ? take.props.title : null)).sort();
			const before = structuredClone(segments);
			const next = merged(segments, into, ids);
			expect(segments).toEqual(before);
			expect(titles(next)).toEqual(titles(segments));
			const one = next.find(({ id }) => id === into);
			const target = segments.find(({ id }) => id === into);
			if (!one || !target) throw new Error('남는 구간이 없다');
			expect(lookOf(one)).toEqual(lookOf(target));
			expect(usedId(one)).toBe(usedId(target));
			const takes = one.takes ?? [];
			expect(new Set(takes.map(({ id }) => id)).size).toBe(takes.length);
			const pairs = takes.flatMap(({ pair }) => pair ?? []);
			expect(new Set(pairs).size).toBe(pairs.length);
			expect(takes.filter(({ use }) => use)).toHaveLength(1);
		}
	});
});
