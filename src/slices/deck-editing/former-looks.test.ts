/** 반영이 저절로 남길 앞 모습을 고르는 규칙을 본다. 장면 코드의 답은 시험이 정하고, 덱의 글은 실제로 읽고 쓴다. */
import { describe, expect, it, vi } from 'vitest';
import { readDeckShape } from './deck.wire.ts';
import { formatDeck, type DeckJson, type LookJson, type SegmentJson, type TakeJson, type TakeLabelJson } from './format.wire.ts';
import { keepFormerLooks, type LookCodes } from './former-looks.client.ts';
import { keepTake, lookOf, useTakes } from './takes.client.ts';

const LIVE = 'a'.repeat(40);
const MERGED = 'b'.repeat(40);
const SCENES = 'c'.repeat(40);
const OLD = 'd'.repeat(40);
const MADE = '2026-12-25';

const look = (title: string, more: Partial<LookJson> = {}): LookJson =>
	({ scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [], ...more });
const row = (id: string, title = id, more: Partial<SegmentJson> = {}): SegmentJson => ({ id, ...look(title), ...more });
const deck = (...segments: SegmentJson[]): DeckJson =>
	({ v: 1, id: 'demo', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments });
const used = (id: string, more: Partial<TakeLabelJson> = {}): TakeJson => ({ id, name: '이름 ' + id, ...more, use: true });
const kept = (id: string, title: string, more: object = {}): TakeJson => ({ id, name: '이름 ' + id, ...look(title), ...more });

/** 코드가 달라진 장면의 이름만 적는다. 나머지는 커밋이 달라도 같다 */
const codes = (...edited: string[]) => ({
	commitOf: vi.fn<LookCodes['commitOf']>(async () => SCENES),
	compare: vi.fn<LookCodes['compare']>(async (pairs) => pairs.map(({ scene }) => edited.includes(scene) ? 'different' : 'same')),
	samePictures: vi.fn<LookCodes['samePictures']>(async () => { throw new Error('그려 볼 것이 없다'); })
});
/** chart 의 코드가 달라졌고 그려 볼 수 있다. same 에 적은 구간만 앞뒤가 똑같이 그려진다 */
const drawnCodes = (...same: string[]) => ({
	...codes(),
	compare: vi.fn<LookCodes['compare']>(async (pairs) => pairs.map(({ scene }) => scene === 'chart' ? 'drawable' : 'same')),
	samePictures: vi.fn<LookCodes['samePictures']>(async (_, pairs) => pairs.map(({ segment }) => same.includes(segment)))
});

/** 덱 하나를 반영한 결과. 남긴 것이 없으면 deck 은 null 이다 */
async function land(before: DeckJson, after: DeckJson, answers: LookCodes = codes(), freshId?: () => string) {
	const input = { id: 'demo', before: formatDeck(before), after: formatDeck(after) };
	const { decks, unkept } = await keepFormerLooks({ live: LIVE, merged: MERGED, made: MADE, decks: [input] }, answers, freshId);
	const [found] = decks;
	if (!found) return { deck: null, segments: [], unkept };
	const read = readDeckShape(found.text, { id: 'demo' });
	if (!read.ok) throw new Error(JSON.stringify(read.errors));
	expect(found.text).toBe(formatDeck(read.deck));
	return { deck: read.deck, segments: found.segments.map(({ id }) => id), scenes: found.segments.map(({ scene }) => scene), unkept };
}

describe('남기는 구간', () => {
	it('값을 고친 구간에만 앞 모습이 남고, 앞 모습의 이름에는 반영한 날이 들어가며, 구간의 id 와 첫 이름은 이어서 고칠 새 모습이 갖는다', async () => {
		const before = deck(row('one', '앞', { notes: '앞 노트', enter: { kind: 'fade' } }), row('two'));
		const { deck: after, segments, unkept } = await land(before, deck(row('one', '뒤'), row('two'), row('three')));
		expect(segments).toEqual(['one']);
		expect(unkept).toEqual([]);
		const [first, ...rest] = after?.segments ?? [];
		expect(lookOf(first)).toEqual(look('뒤'));
		expect(first.takes).toEqual([
			{ id: expect.any(String), name: '12/25 반영 전', made: MADE, at: SCENES, ...look('앞', { notes: '앞 노트', enter: { kind: 'fade' } }) },
			{ id: 'one', name: '버전 1', made: MADE, use: true }
		]);
		expect(first.takes?.[0]?.id).not.toBe('one');
		expect(rest).toEqual([row('two'), row('three')]);
	});

	it('노트와 전환, 멈춤점의 노트만 고친 구간과 옮기기만 한 구간에는 남기지 않는다', async () => {
		const before = deck(row('one', '글', { notes: '앞', beats: [{ at: 0.5, notes: '앞' }], enter: { kind: 'cut' } }), row('two'));
		const after = deck(row('two'), row('one', '글', { notes: '뒤', beats: [{ at: 0.5, notes: '뒤' }], enter: { kind: 'fade' } }));
		expect(await land(before, after)).toEqual({ deck: null, segments: [], unkept: [] });
	});

	it('모습은 같아도 장면이 쓰는 코드가 다르면 남긴다. 견줄 것은 덱이 여럿이어도 한 번에 묻는다', async () => {
		const answers = codes('chart');
		const same = deck(row('one', '글', { scene: 'chart' }), row('two'), row('three', '글', { scene: 'chart' }));
		const { deck: after, segments } = await land(same, same, answers);
		expect(segments).toEqual(['one', 'three']);
		expect(after?.segments[0]?.takes?.[0]).toMatchObject({ scene: 'chart', at: SCENES, props: { title: '글' } });
		expect(answers.compare).toHaveBeenCalledTimes(1);
		expect(answers.compare.mock.calls[0]?.[0]).toEqual([
			{ scene: 'chart', a: LIVE, b: MERGED }, { scene: 'title', a: LIVE, b: MERGED }
		]);
		// 남길 것이 없으면 커밋도 묻지 않는다
		expect(answers.commitOf).toHaveBeenCalledTimes(1);
		const quiet = codes();
		await land(same, same, quiet);
		expect(quiet.commitOf).not.toHaveBeenCalled();
	});

	it('묶은 장면은 그 커밋의 코드로 견주고, 남길 때 at 을 적지 않는다', async () => {
		const answers = codes('chart');
		const pinned = row('one', '글', { scene: 'chart@' + OLD });
		expect((await land(deck(pinned), deck(pinned), answers)).deck).toBeNull();
		expect(answers.compare).not.toHaveBeenCalled();
		const { deck: after, scenes } = await land(deck(pinned), deck(row('one', '글', { scene: 'chart' })), answers);
		expect(scenes).toEqual(['chart@' + OLD]);
		expect(answers.compare.mock.calls[0]?.[0]).toEqual([{ scene: 'chart', a: OLD, b: MERGED }]);
		expect(after?.segments[0]?.takes?.[0]).toMatchObject({ scene: 'chart@' + OLD });
		expect(after?.segments[0]?.takes?.[0]).not.toHaveProperty('at');
	});

	it('이어진 구간, 새 구간, 지운 구간에는 남기지 않는다', async () => {
		const before = deck(row('one', '앞', { part: 'p' }), row('two', '앞', { part: 'q' }), row('three'), row('gone'));
		const after = deck(row('one', '뒤', { part: 'p' }), row('two', '뒤'), row('three', '뒤', { part: 'r' }), row('new'));
		expect(await land(before, after)).toEqual({ deck: null, segments: [], unkept: [] });
	});
});

describe('장면 코드만 달라진 구간', () => {
	const chart = (id: string, title = '글', more: Partial<SegmentJson> = {}) => row(id, title, { scene: 'chart', ...more });

	it('그려 보고 앞뒤가 똑같은 구간에는 남기지 않는다. 덱이 여럿이어도 한 번에 묻고, 합친 뒤의 덱으로 그린다', async () => {
		const answers = drawnCodes('one', 'three');
		const [before, after] = [deck(chart('one'), chart('two'), row('text')), deck(row('text'), chart('one'), chart('two'))];
		const [other, moved] = [deck(chart('three')), { ...deck(chart('three', '글', { notes: '고친 노트' })), theme: 'other' }];
		const { decks } = await keepFormerLooks({
			live: LIVE, merged: MERGED, made: MADE,
			decks: [
				{ id: 'demo', before: formatDeck(before), after: formatDeck(after) },
				{ id: 'more', before: formatDeck({ ...other, id: 'more' }), after: formatDeck({ ...moved, id: 'more' }) }
			]
		}, answers);
		expect(decks.map(({ id, segments }) => ({ id, segments }))).toEqual([{ id: 'demo', segments: [{ id: 'two', scene: 'chart@' + SCENES }] }]);
		const [before1, after1] = ['chart@' + LIVE, 'chart@' + MERGED];
		expect(answers.samePictures.mock.calls).toEqual([[MERGED, [
			{ deck: after, segment: 'one', before: before1, after: after1 }, { deck: after, segment: 'two', before: before1, after: after1 },
			{ deck: { ...moved, id: 'more' }, segment: 'three', before: before1, after: after1 }
		]]]);
	});

	it('묶은 장면은 묶은 커밋의 코드로 그린다', async () => {
		const answers = drawnCodes('one');
		expect((await land(deck(chart('one', '글', { scene: 'chart@' + OLD })), deck(chart('one')), answers)).deck).toBeNull();
		expect((await land(deck(chart('one')), deck(chart('one', '글', { scene: 'chart@' + OLD })), answers)).deck).toBeNull();
		expect(answers.samePictures.mock.calls).toMatchObject([
			[MERGED, [{ before: 'chart@' + OLD, after: 'chart@' + MERGED }]], [MERGED, [{ before: 'chart@' + LIVE, after: 'chart@' + OLD }]]
		]);
	});

	it('값이 다르거나 코드가 같거나 그려서 가릴 수 없는 코드면 그려 보지 않는다', async () => {
		const answers = drawnCodes('one', 'two');
		const before = deck(chart('one', '앞'), row('two', '앞'), chart('three', '글', { beats: [{ at: 1, dur: 800 }] }), row('four'));
		const after = deck(chart('one', '뒤'), row('two', '뒤'), chart('three', '글', { beats: [{ at: 1, dur: 900 }] }), row('four'));
		expect((await land(before, after, answers)).segments).toEqual(['one', 'two', 'three']);
		expect(answers.samePictures).not.toHaveBeenCalled();

		const same = deck(chart('one'));
		const hidden = codes('chart');
		expect((await land(same, same, hidden)).segments).toEqual(['one']);
		expect(hidden.samePictures).not.toHaveBeenCalled();
	});

	it('코드와 함께 들어오거나 나가는 전환이 달라진 구간은 그려 보지 않고 남긴다', async () => {
		const enter = (dur: number) => ({ enter: { kind: 'crossfade', dur } });
		const answers = drawnCodes('one', 'two', 'three', 'four');
		const before = deck(chart('one', '글', enter(300)), chart('two', '글', enter(300)), chart('three', '글', enter(900)), chart('four', '글', enter(300)));
		const after = deck(chart('one', '글', enter(300)), chart('two', '글', enter(300)), chart('three', '글', enter(300)), chart('four', '글', enter(300)));
		// 둘째 구간은 셋째 구간의 전환으로 나간다
		expect((await land(before, after, answers)).segments).toEqual(['two', 'three']);
		expect(answers.samePictures.mock.calls).toMatchObject([[MERGED, [{ segment: 'one' }, { segment: 'four' }]]]);
	});

	it('답이 없는 구간은 남긴다', async () => {
		const same = deck(chart('one'), chart('two'));
		const answers = { ...drawnCodes(), samePictures: async () => [true] };
		expect((await land(same, same, answers)).segments).toEqual(['two']);
	});

	it('그려 보고 다르면, 이미 있는 버전 가운데 코드까지 같은 것만 앞 모습으로 센다', async () => {
		const takes = [kept('v1', '글', { scene: 'chart', at: LIVE }), used('v2')];
		const answers = drawnCodes();
		expect((await land(deck(chart('one', '글', { takes })), deck(chart('one', '글', { takes })), answers)).deck).toBeNull();
		const old = [kept('v1', '글', { scene: 'chart', at: OLD }), used('v2')];
		expect((await land(deck(chart('one', '글', { takes: old })), deck(chart('one', '글', { takes: old })), answers)).segments).toEqual(['one']);
	});

	it('함께 바뀌던 구간 가운데 그림이 달라진 것끼리만 짝을 잇는다', async () => {
		const pair = (id: string) => chart(id, '글', { takes: [kept('old', '옛', { scene: 'chart' }), used('now', { pair: 'loop' })] });
		const same = deck(pair('one'), pair('two'), pair('three'));
		const { deck: found } = await land(same, same, drawnCodes('two'));
		const former = (index: number) => found?.segments[index]?.takes?.find(({ name }) => name === '12/25 반영 전')?.pair;
		expect(former(0)).toEqual(expect.any(String));
		expect(former(2)).toBe(former(0));
		expect(found?.segments[1]).toEqual(same.segments[1]);
	});
});

describe('이미 있는 버전', () => {
	it('에이전트가 앞 모습을 스스로 남겼거나 다른 버전으로 바꾼 구간에는 더하지 않는다', async () => {
		const before = deck(row('one', '앞', { notes: '앞 노트' }), row('two', '둘째', { takes: [used('x'), kept('y', '둘째 시안')] }));
		const after = deck(
			row('one', '뒤', { takes: [kept('v1', '앞', { at: SCENES, notes: '고친 노트' }), used('v2')] }),
			row('two', '둘째 시안', { takes: [kept('x', '둘째', { at: OLD }), used('y')] })
		);
		expect(await land(before, after)).toEqual({ deck: null, segments: [], unkept: [] });
	});

	it('같은 값이라도 그릴 코드가 다른 버전은 앞 모습이 아니다', async () => {
		const before = deck(row('one', '앞', { scene: 'chart' }));
		const after = deck(row('one', '뒤', { scene: 'chart', takes: [kept('v1', '앞', { scene: 'chart', at: OLD }), used('v2')] }));
		const { deck: found } = await land(before, after, codes('chart'));
		expect(found?.segments[0]?.takes?.map(({ name }) => name)).toEqual(['이름 v1', '12/25 반영 전', '이름 v2']);
	});

	it('장면 코드는 쓰는 모습의 앞뒤부터 묻고, 달라진 구간만 나머지 버전과 견주며, 같은 짝을 두 번 묻지 않는다', async () => {
		const takes = (scene: string) => [kept('v1', '글', { scene, at: OLD }), kept('v2', '글', { scene, at: SCENES }), kept('v3', '글', { scene }), used('v4')];
		const rows = (scene: string, ...ids: string[]) => ids.map((id) => row(id, '글', { scene, takes: takes(scene) }));
		const both = deck(...rows('chart', 'one', 'two'), ...rows('quiet', 'three', 'four'));
		const answers = codes('chart');
		expect((await land(both, both, answers)).segments).toEqual(['one', 'two']);
		// v3 은 라이브와 합친 결과를 견준 첫 물음과 같은 짝이다
		expect(answers.compare.mock.calls).toEqual([
			[[{ scene: 'chart', a: LIVE, b: MERGED }, { scene: 'quiet', a: LIVE, b: MERGED }]],
			[[{ scene: 'chart', a: LIVE, b: OLD }, { scene: 'chart', a: LIVE, b: SCENES }]]
		]);
	});

	it('쓰던 버전을 고쳤으면 이름과 id 는 새 모습에 남고, 앞 모습은 반영한 날의 이름을 받으면서 메모와 만든 날을 가져간다', async () => {
		const before = deck(row('one', '앞', { takes: [kept('a', '처음'), used('b', { why: '크게 보인다', made: '2026-12-20' })] }));
		const after = deck(row('one', '뒤', { takes: [kept('a', '처음'), used('b', { why: '더 크게 보인다', made: '2026-12-20' })] }));
		const { deck: found } = await land(before, after);
		expect(found?.segments[0]?.takes).toEqual([
			kept('a', '처음'), { id: expect.any(String), name: '12/25 반영 전', why: '크게 보인다', made: '2026-12-20', at: SCENES, ...look('앞') },
			used('b', { why: '더 크게 보인다', made: MADE })
		]);
		expect(new Set(found?.segments[0]?.takes?.map(({ id }) => id)).size).toBe(3);
	});

	it('같은 날 이어서 반영하면 앞 모습의 이름에 번호가 붙고, 쓰는 버전의 이름은 바뀌지 않는다', async () => {
		let live = row('one', '처음');
		for (const title of ['둘째', '셋째', '넷째']) {
			const { deck: found } = await land(deck(live), deck({ ...live, ...look(title) }));
			live = found?.segments[0] ?? live;
		}
		expect(live.takes?.map(({ name, use }) => [name, use])).toEqual([
			['12/25 반영 전', undefined], ['12/25 반영 전 (2)', undefined], ['12/25 반영 전 (3)', undefined], ['버전 1', true]
		]);
		// 앞 번호를 지웠어도 남은 것보다 큰 번호를 준다. 꼴이 다른 이름은 세지 않는다
		const others = ['12/25 반영 전 (2)', '12/25 반영 전 (둘)', '12/2 반영 전 (7)', '12/25 반영 전후'].map((name, at) => ({ ...kept('k' + at, name), name }));
		const { deck: next } = await land(deck(row('one', '앞', { takes: [...others, used('b')] })), deck(row('one', '뒤', { takes: [...others, used('b')] })));
		expect(next?.segments[0]?.takes?.at(-2)?.name).toBe('12/25 반영 전 (3)');
		for (const [name, expected] of [['12/25 반영 전 (9999)', '12/25 반영 전 (10000)'], ['12/25 반영 전 (9007199254740992)', '12/25 반영 전 (9007199254740993)'], ['12/24 반영 전 (3)', '12/25 반영 전']]) {
			const takes = [{ ...kept('k', '옛 모습'), name }, used('b')];
			const { deck: found } = await land(deck(row('one', '앞', { takes })), deck(row('one', '뒤', { takes })));
			expect(found?.segments[0]?.takes?.at(-2)?.name).toBe(expected);
		}
	});

	it('실험에서 새로 지은 버전을 쓰면 그 이름표는 새 모습의 것이다', async () => {
		const before = deck(row('one', '앞'));
		const label = used('b', { why: '흰 바탕', made: '2026-12-24' });
		const after = deck(row('one', '뒤', { takes: [kept('a', '고치던 것'), label] }));
		const { deck: found } = await land(before, after);
		expect(found?.segments[0]?.takes).toEqual([
			kept('a', '고치던 것'), { id: expect.any(String), name: '12/25 반영 전', made: MADE, at: SCENES, ...look('앞') }, label
		]);
	});

	it('실험이 버전을 하나만 남겼어도 앞 모습은 남고, 남긴 버전이 그 id 와 라이브에서 쓰던 이름을 이어 갖는다', async () => {
		const before = deck(row('one', '앞', { takes: [kept('a', '처음', { why: '첫 안', pair: 'loop' }), used('b')] }));
		for (const [take, label] of [['a', { name: '이름 a', why: '첫 안' }], ['b', { name: '이름 b' }], ['c', { name: '버전 1' }]] as const) {
			const { deck: found } = await land(before, deck(row('one', '뒤', { take })));
			expect(found?.segments[0]).not.toHaveProperty('take');
			expect(found?.segments[0]?.takes).toEqual([
				{ id: expect.any(String), name: '12/25 반영 전', made: MADE, at: SCENES, ...look('앞') }, { id: take, ...label, made: MADE, use: true }
			]);
			expect(['one', 'a', 'b', 'c']).not.toContain(found?.segments[0]?.takes?.[0]?.id);
		}
	});

	it('버전이 하나이던 구간에 실험이 다른 버전을 더하고 쓰던 것을 고쳤으면, 실험의 이름은 그대로이고 앞 모습만 는다', async () => {
		for (const [own, more] of [['one', {}], ['b', { take: 'b' }]] as const) {
			const after = deck(row('one', '뒤', { takes: [used(own), kept('x', '옛 모습')] }));
			const { deck: found } = await land(deck(row('one', '앞', more)), after);
			expect(found?.segments[0]?.takes?.map((take) => [take.id === own || take.id === 'x' ? take.id : '새 id', take.name, 'use' in take])).toEqual([
				['새 id', '12/25 반영 전', false], [own, '이름 ' + own, true], ['x', '이름 x', false]
			]);
		}
	});
});

describe('짝', () => {
	const pair = (id: string, title: string, name = 'loop'): SegmentJson =>
		row(id, title, { takes: [kept('old', title + ' 처음', { pair: 'first' }), used('now', { pair: name })] });

	it('짝이던 구간이 함께 바뀌면 앞 모습끼리도 잇고, 앞 모습으로 돌아가면 함께 돌아간다', async () => {
		const before = deck(pair('one', '앞1'), pair('two', '앞2'), row('three'));
		const { deck: found, segments } = await land(before, deck(pair('one', '뒤1'), pair('two', '뒤2'), row('three')));
		expect(segments).toEqual(['one', 'two']);
		const takes = found?.segments.map((segment) => segment.takes?.map((take) => take.pair));
		const next = takes?.[0]?.[1];
		expect(next).toEqual(expect.any(String));
		expect(['loop', 'first']).not.toContain(next);
		expect(takes).toEqual([['first', next, 'loop'], ['first', next, 'loop'], undefined]);
		const former = found?.segments[0]?.takes?.[1]?.id ?? '';
		expect(found?.segments[0]?.takes?.map(({ id }) => id)).toEqual(['old', former, 'now']);
		const back = useTakes(found?.segments ?? [], 'one', former, { sceneOf: ({ scene }) => scene, commit: MERGED });
		if ('refused' in back) throw new Error(back.refused);
		expect(back.map((segment) => segment.props['title'])).toEqual(['앞1', '앞2', 'three']);
		const forth = useTakes(back, 'two', back[1]?.takes?.[2]?.id ?? '', { sceneOf: ({ scene }) => scene, commit: MERGED });
		if ('refused' in forth) throw new Error(forth.refused);
		expect(forth.map((segment) => segment.props['title'])).toEqual(['뒤1', '뒤2', 'three']);
	});

	it('하나만 바뀌었으면 앞 모습을 잇지 않고, 셋 가운데 둘이 바뀌었으면 그 둘을 잇는다. 실험이 적은 짝은 그대로다', async () => {
		const before = deck(pair('one', '앞1'), pair('two', '앞2'), pair('three', '앞3'));
		const loose = row('two', '뒤2', { takes: [kept('old', '앞2 처음', { pair: 'first' }), used('now')] });
		for (const [after, linked] of [
			[deck(pair('one', '뒤1'), pair('two', '앞2'), pair('three', '앞3')), []],
			[deck(pair('one', '뒤1'), pair('two', '뒤2'), pair('three', '앞3')), ['one', 'two']],
			[deck(pair('one', '뒤1'), loose, pair('three', '앞3')), ['one', 'two']]
		] as const) {
			const { deck: found, segments } = await land(before, after);
			const former = found?.segments.flatMap(({ id, takes }) => {
				const name = segments.includes(id) ? takes?.at(-2)?.pair : undefined;
				return name === undefined ? [] : [{ id, name }];
			}) ?? [];
			expect(former.map(({ id }) => id)).toEqual(linked);
			expect(new Set(former.map(({ name }) => name)).size).toBe(linked.length ? 1 : 0);
			expect(former.map(({ name }) => name)).not.toContain('loop');
			expect(found?.segments.map(({ takes }) => takes?.at(-1)?.pair)).toEqual(after.segments.map(({ takes }) => takes?.at(-1)?.pair));
		}
	});
});

describe('실험이 앞 모습의 일부만 스스로 남긴 짝', () => {
	const paired = (id: string, title: string): SegmentJson => row(id, title, { takes: [kept('old', '처음 ' + id), used('now', { pair: 'loop' })] });
	/** 버전을 남기고 이어 고친 구간. 화면과 명령처럼 남긴 모습이 이름과 짝을 가져가고, 이어 고친 버전에는 짝이 없다 */
	const saved = (id: string, title: string, next: string): SegmentJson => {
		const done = keepTake(paired(id, title), 'copy', MADE, SCENES);
		if (!done) throw new Error(id);
		return { ...done, ...look(next) };
	};
	const titles = (segments: readonly SegmentJson[]) => segments.map(({ props }) => props['title']);
	/** 그 모습의 버전을 골랐을 때 덱에 보이는 글 */
	const choose = (segments: readonly SegmentJson[], id: string, title: string) => {
		const take = segments.find((segment) => segment.id === id)?.takes?.find((row) => !row.use && row.props['title'] === title);
		const next = useTakes(segments, id, take?.id ?? '', { sceneOf: ({ scene }) => scene, commit: MERGED });
		if ('refused' in next) throw new Error(next.refused);
		return next;
	};

	it('저절로 남긴 앞 모습도 남긴 모습과 짝이 되어, 어느 구간에서 골라도 함께 돌아가고 함께 돌아온다', async () => {
		for (const more of [[], ['three'], ['three', 'four']]) {
			const before = deck(paired('one', '앞1'), ...['two', ...more].map((id) => paired(id, '앞 ' + id)));
			const after = deck(saved('one', '앞1', '뒤1'), ...['two', ...more].map((id) => paired(id, '뒤 ' + id)));
			const { deck: found, segments } = await land(before, after);
			expect(segments).toEqual(['two', ...more]);
			const landed = found?.segments ?? [];
			expect(titles(landed)).toEqual(titles(after.segments));
			for (const [from, title, next] of [['one', '앞1', '뒤1'], ['two', '앞 two', '뒤 two']] as const) {
				const back = choose(landed, from, title);
				expect(titles(back)).toEqual(titles(before.segments));
				expect(titles(choose(back, from, next))).toEqual(titles(after.segments));
			}
		}
	});

	it('바뀌지 않은 구간은 앞 모습 쪽에 그대로 이어져 있다', async () => {
		const before = deck(paired('one', '앞1'), paired('two', '앞2'), paired('three', '그대로'));
		const { deck: found } = await land(before, deck(saved('one', '앞1', '뒤1'), paired('two', '뒤2'), paired('three', '그대로')));
		expect(titles(choose(found?.segments ?? [], 'two', '앞2'))).toEqual(['앞1', '앞2', '그대로']);
		expect(found?.segments[2]).toEqual(before.segments[2]);
	});

	it('남긴 뒤 라이브의 모습이 또 바뀌었으면 반영 직전의 모습끼리 잇고, 새 모습은 옛 모습과 짝이 되지 않는다', async () => {
		const before = deck(paired('one', '라이브1'), paired('two', '앞2'));
		const { deck: found, segments } = await land(before, deck(saved('one', '앞1', '뒤1'), paired('two', '뒤2')));
		expect(segments).toEqual(['one', 'two']);
		const landed = found?.segments ?? [];
		expect(titles(choose(landed, 'two', '앞2'))).toEqual(['라이브1', '앞2']);
		expect(titles(choose(landed, 'one', '앞1'))).toEqual(['앞1', '뒤2']);
		expect(titles(choose(choose(landed, 'one', '라이브1'), 'two', '뒤2'))).toEqual(['뒤1', '뒤2']);
	});

	/** 셋 다 고친 덱에서 어느 구간의 앞 모습을 골라도 모두 앞으로, 어느 구간의 새 모습을 골라도 모두 뒤로 간다 */
	const roundTrips = (landed: readonly SegmentJson[], before: readonly string[], after: readonly string[]) => {
		expect(titles(landed)).toEqual(after);
		for (const [at, { id }] of landed.entries()) {
			const back = choose(landed, id, before[at] ?? '');
			expect(titles(back)).toEqual(before);
			for (const [to, { id: from }] of back.entries()) expect(titles(choose(back, from, after[to] ?? ''))).toEqual(after);
		}
	};
	const NEW = ['뒤1', '뒤2', '뒤3'];

	it('남긴 모습 가운데 하나만 반영 직전의 것이 아니어도, 반영 직전의 모습끼리 모두 잇는다', async () => {
		const before = deck(paired('one', '앞1'), paired('two', '라이브2'), paired('three', '앞3'));
		const { deck: found } = await land(before, deck(saved('one', '앞1', '뒤1'), saved('two', '옛2', '뒤2'), paired('three', '뒤3')));
		const landed = found?.segments ?? [];
		roundTrips(landed, ['앞1', '라이브2', '앞3'], NEW);
		expect(titles(choose(landed, 'two', '옛2'))).toEqual(['뒤1', '옛2', '뒤3']);
	});

	it('앞 모습과 그림이 같은 짝 없는 버전이 이미 있으면 그 버전을 앞 모습의 짝에 넣는다', async () => {
		const before = deck(paired('one', '앞1'), paired('two', '앞2'), paired('three', '앞3'));
		const has = row('two', '뒤2', { takes: [kept('same', '앞2'), used('now', { pair: 'loop' })] });
		const { deck: found, segments } = await land(before, deck(saved('one', '앞1', '뒤1'), has, paired('three', '뒤3')));
		expect(segments).toEqual(['three']);
		roundTrips(found?.segments ?? [], ['앞1', '앞2', '앞3'], NEW);
	});

	it('실험이 버전을 하나만 남겨 이름표가 사라진 구간도 쓰던 버전이면 짝을 되찾는다', async () => {
		const before = deck(paired('one', '앞1'), paired('two', '앞2'), paired('three', '앞3'));
		for (const first of [saved('one', '앞1', '뒤1'), paired('one', '뒤1')]) {
			const { deck: found } = await land(before, deck(first, row('two', '뒤2', { take: 'now' }), paired('three', '뒤3')));
			roundTrips(found?.segments ?? [], ['앞1', '앞2', '앞3'], NEW);
		}
	});

	it('다른 짝이 있는 버전은 그 짝에 두고, 나머지 앞 모습끼리만 잇는다. 더할 앞 모습이 없으면 덱을 고치지 않는다', async () => {
		const before = deck(paired('one', '앞1'), paired('two', '앞2'), paired('three', '앞3'));
		const has = row('two', '뒤2', { takes: [kept('same', '앞2', { pair: 'other' }), used('now', { pair: 'loop' })] });
		const { deck: found } = await land(before, deck(saved('one', '앞1', '뒤1'), has, paired('three', '뒤3')));
		expect(titles(choose(found?.segments ?? [], 'three', '앞3'))).toEqual(['앞1', '뒤2', '앞3']);
		expect(found?.segments[1]).toEqual(has);
		expect((await land(before, deck(saved('one', '앞1', '뒤1'), has, saved('three', '앞3', '뒤3')))).deck).toBeNull();
	});

	it('실험이 쓰는 버전에 따로 적은 짝은 바꾸지 않는다', async () => {
		const before = deck(paired('one', '앞1'), paired('two', '앞2'), row('three'));
		const own = row('two', '뒤2', { takes: [kept('old', '처음 two'), used('now', { pair: 'mine' })] });
		const { deck: found } = await land(before, deck(saved('one', '앞1', '뒤1'), own, row('three')));
		expect(found?.segments.map(({ takes }) => takes?.find((take) => 'use' in take)?.pair)).toEqual([undefined, 'mine', undefined]);
		expect(titles(choose(found?.segments ?? [], 'one', '앞1'))).toEqual(['앞1', '앞2', 'three']);
	});

	it('새 짝의 이름은 덱에 있는 짝과 겹치지 않는다', async () => {
		const other = row('three', '셋', { takes: [kept('x', '셋 처음', { pair: 'busy' }), used('y')] });
		const ids = ['busy', 'loop', 'free', 'id1', 'id2'];
		const freshId = () => ids.shift() ?? 'none';
		const { deck: found } = await land(deck(paired('one', '앞1'), paired('two', '앞2'), other), deck(paired('one', '뒤1'), paired('two', '뒤2'), other), codes(), freshId);
		expect(found?.segments.map(({ takes }) => takes?.at(-2)?.pair)).toEqual(['free', 'free', 'busy']);
		expect(titles(choose(found?.segments ?? [], 'one', '앞1'))).toEqual(['앞1', '앞2', '셋']);
	});
});

describe('이미 이은 짝', () => {
	const moved = (id: string, title: string, pair?: string): SegmentJson => row(id, title + ' 시안', {
		takes: [kept('now', title, { at: OLD, pair: 'loop' }), kept('edited', '고치던 것'), used('trial', { ...(pair !== undefined && { pair }) })]
	});
	const former = (id: string, title: string): SegmentJson => row(id, title + ' 고침', { takes: [kept('old', title), used('now', { pair: 'loop' })] });

	it.each([
		{ pairs: ['trial', 'trial'], what: '모두' }, { pairs: ['trial', undefined], what: '일부만' }
	])('새로 쓰는 버전에 짝이 $what 있어도 그대로 둔다', async ({ pairs }) => {
		const after = deck(moved('one', '앞1', pairs[0]), moved('two', '앞2', pairs[1]));
		const { deck: found, segments, unkept } = await land(deck(former('one', '앞1'), former('two', '앞2')), after);
		expect(unkept).toEqual([]);
		expect(segments).toEqual(['one', 'two']);
		expect(found?.segments.map(({ takes }) => takes?.find((take) => 'use' in take)?.pair)).toEqual(pairs);
	});
});

describe('남기지 못하는 덱', () => {
	it('비율이 바뀌었거나 읽을 수 없는 덱은 까닭을 주고, 다른 덱은 그대로 남긴다', async () => {
		const before = deck(row('one', '앞'));
		const after = deck(row('one', '뒤'));
		const input = (id: string, from: string | null, to: string | null) => ({ id, before: from, after: to });
		const text = (value: DeckJson, id: string) => formatDeck({ ...value, id });
		const { decks, unkept } = await keepFormerLooks({
			live: LIVE, merged: MERGED, made: MADE, decks: [
				input('wide', text(before, 'wide'), text({ ...after, canvas: { w: 1280, h: 800 } }, 'wide')),
				input('broken', '{', text(after, 'broken')), input('huge', null, text(after, 'huge')),
				input('demo', formatDeck(before), formatDeck(after))
			]
		}, codes());
		expect(decks.map(({ id, segments }) => [id, segments])).toEqual([['demo', [{ id: 'one', scene: 'title@' + SCENES }]]]);
		expect(unkept.map(({ deck }) => deck)).toEqual(['wide', 'broken', 'huge']);
		for (const { message } of unkept) expect(message).toMatch(/니다\.$/);
		expect(unkept[0]?.message).toContain('비율');
	});

	it('장면의 커밋을 적을 수 없는 저장소에서는 남기지 않고 까닭을 준다', async () => {
		const answers = { ...codes(), commitOf: async () => null };
		const found = await land(deck(row('one', '앞')), deck(row('one', '뒤')), answers);
		expect(found.deck).toBeNull();
		expect(found.unkept).toEqual([{ deck: 'demo', message: expect.stringMatching(/니다\.$/) }]);
	});

	it('줄을 맞추지 않은 덱도 뜻을 바꾸지 않고 안정된 꼴로 쓴다', async () => {
		const after = deck(row('one', '뒤', { adjust: [{ at: '/title', size: 40 }] }), row('two', '둘', { source: '출처' }));
		const { decks } = await keepFormerLooks({
			live: LIVE, merged: MERGED, made: MADE,
			decks: [{ id: 'demo', before: JSON.stringify(deck(row('one', '앞'), row('two'))), after: JSON.stringify(after) }]
		}, codes());
		const read = readDeckShape(decks[0]?.text ?? '', { id: 'demo' });
		if (!read.ok) throw new Error(JSON.stringify(read.errors));
		expect(read.deck.segments.map(lookOf)).toEqual(after.segments.map(lookOf));
	});
});

it('반영 전의 링크와 글 강조는 앞 버전에, 구역은 지금 구간에만 남긴다', async () => {
	const before = row('one', '앞', { section: 'a', links: [{ at: '/title', to: { segment: 'two' } }], marks: [{ at: '/title', text: '앞', bold: true }] });
	const now = row('one', '뒤', { section: 'b', links: [{ at: '/title', to: { url: 'https://example.org' } }] });
	const { deck: after } = await land(deck(before), deck(now));
	const saved = after?.segments[0];
	expect(saved).toMatchObject(now);
	expect(saved).not.toHaveProperty('marks');
	expect(saved?.takes?.[0]).toMatchObject(lookOf(before));
	expect(saved?.takes?.[0]).not.toHaveProperty('section');
});
