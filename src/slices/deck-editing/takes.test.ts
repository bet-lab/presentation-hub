/** 구간의 버전을 다루는 순수 함수를 본다. 뒤쪽 시험은 덱과 조작을 무작위로 지어, 오가도 처음으로 돌아오고 노트와 멈춤점이 사라지지 않는지 본다. */
import { describe, expect, it } from 'vitest';
import { formatDeck, type DeckJson, type KeptTakeJson, type LookJson, type SegmentJson, type TakeJson } from './format.wire.ts';
import {
	addTake, deckWithTake, keepTake, keptCount, labelTake, lookOf, openedWithoutTakes, partnersOf, removeTakes, takeLook, usedId, useTakes, withoutTakes,
	type TakeCode
} from './takes.client.ts';

const THEN = 'a'.repeat(40);
const NOW = 'b'.repeat(40);
/** 장면을 고치지 않은 세대. 적힌 이름 그대로 그린다 */
const same: TakeCode = { sceneOf: ({ scene }) => scene, commit: NOW };
/** 버전 하나를 지운 구간. 지울 수 없으면 null이다 */
function removeTake(segment: SegmentJson, take: string): SegmentJson | null {
	const next = removeTakes([segment], [{ segment: segment.id, take }], [], same);
	return 'refused' in next ? null : next[0];
}

const look = (title: string, more: Partial<LookJson> = {}): LookJson =>
	({ scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [], ...more });
const used = (id: string, more: Partial<Omit<KeptTakeJson, 'use'>> = {}): TakeJson => ({ id, name: '이름 ' + id, ...more, use: true });
const kept = (id: string, title: string, more: Partial<KeptTakeJson> = {}): KeptTakeJson => ({ id, name: '이름 ' + id, ...look(title), ...more });
const deck = (...segments: SegmentJson[]): DeckJson =>
	({ v: 1, id: 'demo', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments });

const swap = (segments: readonly SegmentJson[], segment: string, id: string, code = same): SegmentJson[] => {
	const next = useTakes(segments, segment, id, code);
	if ('refused' in next) throw new Error(JSON.stringify(next));
	return next;
};

const a: SegmentJson = {
	id: 'a', ...look('쓰는 글', { notes: '쓰는 노트', beats: [{ at: 0.5 }, { at: 1, notes: '끝' }], enter: { kind: 'fade' } }),
	takes: [
		used('one', { made: '2026-12-24', why: '크게 보인다', pair: 'p1' }),
		kept('two', '남긴 글', { made: '2026-12-23', pair: 'p2', at: THEN, notes: '남긴 노트', beats: [{ at: 1 }], source: '출처' })
	]
};
const b: SegmentJson = { id: 'b', ...look('둘째'), takes: [kept('x', '둘째 옛 글', { pair: 'p2' }), used('y', { pair: 'p1' })] };
const c: SegmentJson = { id: 'c', ...look('셋째') };

describe('쓰는 버전 바꾸기', () => {
	it('짝의 버전이 함께 바뀌어도 발표 제외는 슬라이드마다 그대로다', () => {
		const next = swap([{ ...a, skip: true }, b], 'a', 'two');
		expect(next[0].skip).toBe(true);
		expect(next[1]).not.toHaveProperty('skip');
		expect(next[0].takes?.every((take) => !('skip' in take))).toBe(true);
		expect(swap(next, 'a', 'one')[0].skip).toBe(true);
	});

	it('짝까지 함께 바꾸고, 앞에 쓰던 모습은 노트와 멈춤점을 가진 채 제자리에 남는다', () => {
		const [first, second, third] = swap([a, b, c], 'a', 'two');
		expect(first).toEqual({
			id: 'a', ...look('남긴 글', { notes: '남긴 노트', beats: [{ at: 1 }], source: '출처' }),
			takes: [
				{ id: 'one', name: '이름 one', made: '2026-12-24', why: '크게 보인다', pair: 'p1', at: NOW, ...lookOf(a) },
				{ id: 'two', name: '이름 two', made: '2026-12-23', pair: 'p2', use: true }
			]
		});
		expect(second).toMatchObject({ props: { title: '둘째 옛 글' }, takes: [{ id: 'x', use: true }, { id: 'y', at: NOW, props: { title: '둘째' } }] });
		expect(third).toBe(c);
	});

	it('장면을 고친 뒤에는 남길 때의 커밋에 묶은 장면을 쓰고, 다시 물러나면 묶인 이름 그대로 남는다', () => {
		const changed: TakeCode = { sceneOf: ({ scene, at }) => at === undefined ? scene : `${scene}@${at}`, commit: NOW };
		const [first] = swap([a], 'a', 'two', changed);
		expect(first.scene).toBe('title@' + THEN);
		expect(first).not.toHaveProperty('at');
		const [back] = swap([first], 'a', 'one', changed);
		// 물러날 때 적은 커밋(NOW)의 장면으로 돌아온다
		expect(back.scene).toBe('title@' + NOW);
		expect(back.takes?.[1]).toMatchObject({ id: 'two', scene: 'title@' + THEN });
		expect(back.takes?.[1]).not.toHaveProperty('at');
	});

	it('커밋하지 않은 장면이 있는 폴더에서는 커밋을 적지 않는다', () => {
		expect(swap([a], 'a', 'two', { ...same, commit: null })[0].takes?.[0]).not.toHaveProperty('at');
	});

	it('이미 쓰는 버전이면 그대로고, 없는 것과 그릴 수 없는 것은 까닭을 준다', () => {
		expect(swap([a, c], 'a', 'one')).toEqual([a, c]);
		expect(useTakes([a], 'a', 'none', same)).toEqual({ refused: 'gone', segment: 'a' });
		expect(useTakes([a], 'none', 'one', same)).toEqual({ refused: 'gone', segment: 'none' });
		expect(useTakes([c], 'c', 'one', same)).toEqual({ refused: 'gone', segment: 'c' });
		// 짝 하나를 그릴 수 없으면 둘 다 바꾸지 않는다
		const lost: TakeCode = { sceneOf: ({ scene, at }) => at === undefined ? null : scene, commit: NOW };
		expect(useTakes([a, b], 'a', 'two', lost)).toEqual({ refused: 'undrawable', segment: 'b' });
	});

	it('짝은 이름이 같은 다른 구간의 버전이다', () => {
		expect(partnersOf([a, c, b], 'a', 'two')).toEqual([{ segment: 'b', take: 'x', index: 2 }]);
		expect(partnersOf([a, c], 'a', 'two')).toEqual([]);
		expect(partnersOf([a, b], 'a', 'none')).toEqual([]);
	});
});

describe('버전 남기기·이름·지우기', () => {
	it('처음 남기면 지금 모습이 버전 1이고, 이어서 고치는 것이 버전 2이며 구간의 id를 갖는다', () => {
		const next = keepTake(c, 'k1', '2026-12-25', NOW);
		expect(next).toEqual({ ...c, takes: [
			{ id: 'k1', name: '버전 1', made: '2026-12-25', at: NOW, ...look('셋째') }, { id: 'c', name: '버전 2', made: '2026-12-25', use: true }
		] });
	});

	it('이름과 메모와 짝은 남긴 쪽을 따라가고, 이어서 고치는 버전은 쓰던 id로 바로 뒤에서 가장 큰 번호의 다음을 받는다', () => {
		const numbered: SegmentJson = { ...a, takes: [kept('old', '옛것', { name: '버전 7' }), used('one', { why: '메모', pair: 'p1' }), kept('two', '남긴 글')] };
		expect(keepTake(numbered, 'new', '2026-12-25', null)?.takes).toEqual([
			numbered.takes?.[0],
			{ id: 'new', name: '이름 one', why: '메모', pair: 'p1', ...lookOf(a) },
			{ id: 'one', name: '버전 8', made: '2026-12-25', use: true },
			numbered.takes?.[2]
		]);
	});

	it('이어진 구간과 겹치는 id 는 남기지 않는다', () => {
		expect(keepTake({ ...c, part: 'p' }, 'k1', '2026-12-25', NOW)).toBeNull();
		expect(keepTake(a, 'two', '2026-12-25', NOW)).toBeNull();
		expect(keepTake(a, 'one', '2026-12-25', NOW)).toBeNull();
		expect(keepTake(c, 'c', '2026-12-25', NOW)).toBeNull();
	});

	it('이름과 메모를 바꾼다. 빈 이름은 바꾸지 않고 빈 메모는 지운다', () => {
		expect(labelTake(a, 'one', { name: ' 새\n이름 ', why: ' ' })?.takes?.[0]).toEqual({ id: 'one', name: '새 이름', made: '2026-12-24', pair: 'p1', use: true });
		expect(labelTake(a, 'two', { name: ' ', why: '흰 배경' })?.takes?.[1]).toEqual({ ...a.takes?.[1], why: '흰 배경' });
		expect(labelTake(a, 'none', { name: '새 이름' })).toBeNull();
	});

	it('쓰는 버전은 지우지 않고, 하나만 남으면 목록 대신 그 버전의 id 를 적는다. 구간의 id 와 같으면 적지 않는다', () => {
		expect(removeTake(a, 'one')).toBeNull();
		expect(removeTake(a, 'none')).toBeNull();
		expect(removeTake(a, 'two')).toEqual({ id: 'a', ...lookOf(a), take: 'one' });
		expect(removeTake(a, 'two')).not.toHaveProperty('takes');
		const three = { ...a, takes: [...a.takes ?? [], kept('three', '셋째 글')] };
		expect(removeTake(three, 'two')?.takes?.map(({ id }) => id)).toEqual(['one', 'three']);
		const twice = keepTake(c, 'k1', '2026-12-25', NOW);
		expect(twice && removeTake(twice, 'k1')).toEqual(c);
	});

	it('여러 구간의 버전을 한 번에 지운다. 쓰는 것을 지우면 대신 쓸 버전으로 바꾸고 남는 짝도 함께 바꾼다', () => {
		const at = (...rows: [string, string][]) => rows.map(([segment, take]) => ({ segment, take }));
		const three = { ...a, takes: [...a.takes ?? [], kept('three', '셋째 글')] };
		const done = removeTakes([three, b, c], at(['a', 'one']), at(['a', 'two']), same);
		if ('refused' in done) throw new Error(done.refused);
		expect(done[0]).toMatchObject({ props: { title: '남긴 글' }, takes: [{ id: 'two', use: true }, { id: 'three' }] });
		// 짝인 버전으로 함께 바뀌고, 짝을 잃은 버전은 남는다
		expect(done[1]).toMatchObject({ props: { title: '둘째 옛 글' }, takes: [{ id: 'x', use: true }, { id: 'y' }] });
		expect(done[2]).toBe(c);
		// 지울 버전의 짝은 따라가지 않는다
		const apart = removeTakes([three, b], at(['a', 'one'], ['b', 'x']), at(['a', 'two']), same);
		expect(apart).toMatchObject([{ props: { title: '남긴 글' } }, { ...lookOf(b), take: 'y' }]);
		// 두 구간이 서로 다른 짝을 부르면 뒤에 적은 것을 따르고, 이미 쓰는 버전은 그대로 둔다
		const third: SegmentJson = { id: 'c', ...look('셋째'), takes: [used('u', { pair: 'q2' }), kept('v', '셋째 옛 글', { pair: 'p2' })] };
		const other: SegmentJson = { id: 'd', ...look('넷째'), takes: [used('m'), kept('n', '넷째 옛 글', { pair: 'q2' }), kept('o', '넷째 더 옛 글')] };
		const crossed = removeTakes([three, third, other], at(['a', 'one'], ['d', 'm']), at(['a', 'two'], ['d', 'n']), same);
		if ('refused' in crossed) throw new Error(crossed.refused);
		expect(crossed.map(usedId)).toEqual(['two', 'u', 'n']);
		expect(crossed[1]).toBe(third);
		expect(removeTakes([three, b], at(['a', 'two'], ['b', 'y']), [], same)).toEqual({ refused: 'in-use', segment: 'b' });
		expect(removeTakes([three, b], at(['a', 'two'], ['b', 'none']), [], same)).toEqual({ refused: 'gone', segment: 'b' });
		expect(removeTakes([three, b], at(['a', 'one']), at(['a', 'two']), { ...same, sceneOf: () => null })).toMatchObject({ refused: 'undrawable' });
	});

	it('하나만 남은 구간에서 다시 버전을 만들어도 쓰던 버전이 id 를 이어 갖고, 구간의 id 는 다른 버전이 받지 않는다', () => {
		const alone = removeTake(a, 'two');
		if (!alone) throw new Error('버전을 지우지 못했다');
		expect(usedId(alone)).toBe('one');
		expect(keepTake(alone, 'one', '2026-12-25', NOW)).toBeNull();
		const again = keepTake(alone, 'k', '2026-12-25', NOW);
		expect(again).not.toHaveProperty('take');
		expect(again?.takes?.map(({ id, use }) => [id, use])).toEqual([['k', undefined], ['one', true]]);
		const added = addTake(alone, look('옛 글'), { id: 'old', made: '2026-12-20', commit: THEN }, '2026-12-25');
		expect(added).not.toHaveProperty('take');
		expect(added?.takes?.map(({ id, use }) => [id, use])).toEqual([['one', true], ['old', undefined]]);
	});

	it('함께 사라질 버전은 쓰지 않는 것만 센다', () => {
		expect(keptCount([a, b, c])).toBe(2);
		expect(keptCount([c])).toBe(0);
	});
});

describe('떼기', () => {
	it('밖으로 나가는 덱에는 쓰는 모습만 있고, 버전이 없는 덱은 같은 값이다', () => {
		const whole = deck(a, b, c);
		expect(withoutTakes(whole)).toEqual(deck({ id: 'a', ...lookOf(a) }, { id: 'b', ...lookOf(b) }, c));
		expect(formatDeck(withoutTakes(whole))).not.toMatch(/takes|남긴|이름|크게/);
		const plain = deck(c);
		expect(withoutTakes(plain)).toBe(plain);
		// 하나만 남은 버전의 id 도 밖에서는 쓸 데가 없다. 버전을 정리했다고 그림이 다른 것으로 세지 않는다
		expect(withoutTakes(deck({ ...c, take: 'one' }))).toEqual(plain);
	});

	it('견주어 볼 덱은 그 버전을 짝과 함께 끼우고 나머지는 뗀다', () => {
		const shown = deckWithTake(deck(a, b, c), 'a', 'two', same);
		if ('refused' in shown) throw new Error(shown.refused);
		expect(shown.segments.map(({ props }) => props.title)).toEqual(['남긴 글', '둘째 옛 글', '셋째']);
		expect(shown.segments.some((segment) => 'takes' in segment)).toBe(false);
		expect(deckWithTake(deck(a), 'a', 'none', same)).toEqual({ refused: 'gone', segment: 'a' });
	});

	it('어느 버전의 모습이든 뽑고, 쓰는 버전이면 구간의 것을 준다', () => {
		expect(takeLook(a, 'one')).toEqual(lookOf(a));
		expect(takeLook(a, 'two')).toEqual(look('남긴 글', { notes: '남긴 노트', beats: [{ at: 1 }], source: '출처' }));
		expect(takeLook(a, 'none')).toBeNull();
		expect(takeLook(c, 'one')).toBeNull();
	});

	it('연 결과에서는 쓰지 않는 버전의 경고를 빼고, 그 버전의 잘못은 자리만 알린다', () => {
		const at = (path: string, message = '장면 hidden 이 없다') => ({ rule: 'unknown-scene', path, message });
		expect(openedWithoutTakes({ ok: true, deck: deck(a), warnings: [at('/segments/0/scene'), at('/segments/0/takes/1/scene')] }))
			.toEqual({ ok: true, deck: withoutTakes(deck(a)), warnings: [at('/segments/0/scene')] });
		const failed = openedWithoutTakes({
			ok: false, errors: [at('/segments/0/seed'), at('/segments/0/takes/1/props/secret'), at('/segments/0/takes/1/scene'), at('/segments/2/takes')]
		});
		expect(failed).toMatchObject({ ok: false, errors: [{ path: '/segments/0/seed' }, { path: '/segments/0/takes/1' }, { path: '/segments/2/takes' }] });
		expect(JSON.stringify(failed)).not.toContain('secret');
	});
});

// ---------- 무작위 ----------

const SEED = 20261225;
const GAMES = 60;
const MOVES = 40;

/** 작고 되풀이되는 난수(mulberry32) */
function random(seed: number) {
	let state = seed;
	return (below: number): number => {
		state = (state + 0x6d2b79f5) | 0;
		let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
		mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
		return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
	};
}

function game(seed: number) {
	const pick = random(seed);
	let count = 0;
	const maybe = <T extends object>(value: T): T | Record<string, never> => pick(2) ? value : {};
	const anyLook = (): LookJson => {
		const mark = `${seed}-${count++}`;
		return {
			scene: ['title', 'chart', 'chart--wide', 'title@' + THEN][pick(4)], sceneVersion: 1 + pick(3), seed: pick(9), props: { title: '글 ' + mark },
			...maybe({ range: [0, 0.9] satisfies [number, number] }),
			beats: Array.from({ length: pick(4) }, (_, index) => ({ at: (index + 1) / 5, ...maybe({ notes: `멈춤 ${mark}.${index}` }) })),
			...maybe({ enter: { kind: 'fade', dur: 100 + pick(9) } }), ...maybe({ notes: '노트 ' + mark }), ...maybe({ source: '출처 ' + mark }),
			...maybe({ pageFrame: false as const }), ...maybe({ canvas: { w: 1280, h: 800 } as const }), ...maybe({ adjust: [{ at: '/title', size: 20 + pick(9) }] })
		};
	};
	const segments = Array.from({ length: 1 + pick(4) }, (_, index): SegmentJson => {
		const size = pick(5);
		if (size < 2) return { id: 's' + index, ...anyLook(), ...maybe({ part: 'part' + index }) };
		const inUse = pick(size);
		const takes = Array.from({ length: size }, (_, at): TakeJson => {
			const label = { id: 't' + at, name: `이름 ${index}.${at}`, ...maybe({ why: `메모 ${index}.${at}` }), ...maybe({ pair: 'pair' + at }) };
			const shape = anyLook();
			return at === inUse ? { ...label, use: true } : { ...label, ...shape, ...(shape.scene.includes('@') ? {} : maybe({ at: THEN })) };
		});
		return { id: 's' + index, ...anyLook(), takes };
	});
	return { pick, deck: deck(...segments) };
}

/** 커밋을 뺀 글. 장면을 고치지 않았으면 오간 뒤에도 이 글이 같다 */
const textOf = (value: DeckJson): string => formatDeck(value).replace(/^ *"at": "[0-9a-f]{40}",\n/gm, '');
const written = (value: DeckJson): string[] => (formatDeck(value).match(/"(?:노트|멈춤|출처|글|메모|이름) [^"]*"/g) ?? []).sort();

describe('무작위', () => {
	it('장면을 고치지 않았으면 다른 버전으로 갔다가 돌아온 덱이 커밋만 빼고 처음과 글자까지 같다', () => {
		let swaps = 0;
		for (let index = 0; index < GAMES; index++) {
			const { deck: start } = game(SEED + index);
			for (const segment of start.segments) {
				const from = segment.takes?.find((take) => take.use);
				for (const take of segment.takes ?? []) {
					// 짝의 짝까지 돌아오려면 돌아갈 버전이 같은 구간들을 되돌려야 한다
					const partners = partnersOf(start.segments, segment.id, take.id).map((row) => row.segment);
					const gone = swap(start.segments, segment.id, take.id);
					const back = [segment.id, ...partners].reduce((rows, id) => {
						const before = start.segments.find((row) => row.id === id)?.takes?.find((row) => row.use);
						// 짝을 따라가지 않게 한 구간만 떼어 되돌린다
						return rows.map((row) => row.id === id && before ? swap([row], id, before.id)[0] : row);
					}, gone);
					expect(textOf(deck(...back)), `${index} ${segment.id} ${from?.id} ${take.id}`).toBe(textOf(start));
					swaps++;
				}
			}
		}
		expect(swaps).toBeGreaterThan(GAMES);
	});

	it('버전을 아무리 오가고 이름을 바꿔도 노트·멈춤점·글이 하나도 사라지거나 늘지 않고, 쓰는 버전은 늘 하나다', () => {
		for (let index = 0; index < GAMES; index++) {
			const { pick, deck: start } = game(SEED + 1000 + index);
			const texts = written(start);
			let now = start;
			for (let move = 0; move < MOVES; move++) {
				const segment = now.segments[pick(now.segments.length)];
				const take = segment.takes?.[pick(segment.takes.length)];
				if (take) now = { ...now, segments: swap(now.segments, segment.id, take.id) };
			}
			expect(written(now), String(index)).toEqual(texts);
			for (const [at, { takes, part }] of now.segments.entries()) {
				expect(takes?.map(({ id, name }) => id + name)).toEqual(start.segments[at].takes?.map(({ id, name }) => id + name));
				expect(takes?.filter((take) => take.use).length ?? 1).toBe(1);
				expect(part).toBe(start.segments[at].part);
			}
		}
	});

	it('남기고, 앞 모습으로 물러나 이어서 고치던 것을 지우면 쓰는 버전의 id만 빼고 처음과 같다', () => {
		for (let index = 0; index < GAMES; index++) {
			for (const segment of game(SEED + 2000 + index).deck.segments) {
				if (segment.part !== undefined) continue;
				const more = keepTake(segment, 'kept', '2026-12-25', NOW);
				const own = usedId(segment);
				if (!more) throw new Error('버전을 남기지 못했다');
				expect(usedId(more)).toBe(own);
				expect(keptCount([more])).toBe(keptCount([segment]) + 1);
				const back = removeTake(swap([more], segment.id, 'kept')[0], own);
				if (!back) throw new Error('버전을 지우지 못했다');
				expect(usedId(back)).toBe('kept');
				const { takes, ...rest } = { ...back, take: undefined };
				const named = { ...rest, ...(takes && { takes: takes.map((take) => take.id === 'kept' ? { ...take, id: own } : take) }) };
				expect(textOf(deck(named))).toBe(textOf(deck(segment)));
			}
		}
	});
});
