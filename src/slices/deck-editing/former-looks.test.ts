/** 반영이 저절로 남길 앞 모습을 고르는 규칙을 본다. 장면 코드의 답은 시험이 정하고, 덱의 글은 실제로 읽고 쓴다. */
import { describe, expect, it, vi } from 'vitest';
import { readDeckShape } from './deck.wire.ts';
import { formatDeck, type DeckJson, type LookJson, type SegmentJson, type TakeJson, type TakeLabelJson } from './format.wire.ts';
import { keepFormerLooks, type SceneCodes } from './former-looks.client.ts';
import { lookOf, useTakes } from './takes.client.ts';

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
	commitOf: vi.fn<SceneCodes['commitOf']>(async () => SCENES),
	same: vi.fn<SceneCodes['same']>(async (pairs) => pairs.map(({ scene }) => !edited.includes(scene)))
});

/** 덱 하나를 반영한 결과. 남긴 것이 없으면 deck 은 null 이다 */
async function land(before: DeckJson, after: DeckJson, answers: SceneCodes = codes()) {
	const input = { id: 'demo', before: formatDeck(before), after: formatDeck(after) };
	const { decks, unkept } = await keepFormerLooks({ live: LIVE, merged: MERGED, made: MADE, decks: [input] }, answers);
	const [found] = decks;
	if (!found) return { deck: null, segments: [], unkept };
	const read = readDeckShape(found.text, { id: 'demo' });
	if (!read.ok) throw new Error(JSON.stringify(read.errors));
	expect(found.text).toBe(formatDeck(read.deck));
	return { deck: read.deck, segments: found.segments.map(({ id }) => id), scenes: found.segments.map(({ scene }) => scene), unkept };
}

describe('남기는 구간', () => {
	it('값을 고친 구간에만 앞 모습이 남고, 이름표는 앞에 쓰던 쪽이, 구간의 id 는 이어서 고칠 새 모습이 갖는다', async () => {
		const before = deck(row('one', '앞', { notes: '앞 노트', enter: { kind: 'fade' } }), row('two'));
		const { deck: after, segments, unkept } = await land(before, deck(row('one', '뒤'), row('two'), row('three')));
		expect(segments).toEqual(['one']);
		expect(unkept).toEqual([]);
		const [first, ...rest] = after?.segments ?? [];
		expect(lookOf(first)).toEqual(look('뒤'));
		expect(first.takes).toEqual([
			{ id: expect.any(String), name: '버전 1', made: MADE, at: SCENES, ...look('앞', { notes: '앞 노트', enter: { kind: 'fade' } }) },
			{ id: 'one', name: '버전 2', made: MADE, use: true }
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
		expect(answers.same).toHaveBeenCalledTimes(1);
		expect(answers.same.mock.calls[0]?.[0]).toEqual([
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
		expect(answers.same).not.toHaveBeenCalled();
		const { deck: after, scenes } = await land(deck(pinned), deck(row('one', '글', { scene: 'chart' })), answers);
		expect(scenes).toEqual(['chart@' + OLD]);
		expect(answers.same.mock.calls[0]?.[0]).toEqual([{ scene: 'chart', a: OLD, b: MERGED }]);
		expect(after?.segments[0]?.takes?.[0]).toMatchObject({ scene: 'chart@' + OLD });
		expect(after?.segments[0]?.takes?.[0]).not.toHaveProperty('at');
	});

	it('이어진 구간, 새 구간, 지운 구간에는 남기지 않는다', async () => {
		const before = deck(row('one', '앞', { part: 'p' }), row('two', '앞', { part: 'q' }), row('three'), row('gone'));
		const after = deck(row('one', '뒤', { part: 'p' }), row('two', '뒤'), row('three', '뒤', { part: 'r' }), row('new'));
		expect(await land(before, after)).toEqual({ deck: null, segments: [], unkept: [] });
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
		expect(found?.segments[0]?.takes?.map(({ name }) => name)).toEqual(['이름 v1', '버전 3', '이름 v2']);
	});

	it('장면 코드는 쓰는 모습의 앞뒤부터 묻고, 달라진 구간만 나머지 버전과 견주며, 같은 짝을 두 번 묻지 않는다', async () => {
		const takes = (scene: string) => [kept('v1', '글', { scene, at: OLD }), kept('v2', '글', { scene, at: SCENES }), kept('v3', '글', { scene }), used('v4')];
		const rows = (scene: string, ...ids: string[]) => ids.map((id) => row(id, '글', { scene, takes: takes(scene) }));
		const both = deck(...rows('chart', 'one', 'two'), ...rows('quiet', 'three', 'four'));
		const answers = codes('chart');
		expect((await land(both, both, answers)).segments).toEqual(['one', 'two']);
		// v3 은 라이브와 합친 결과를 견준 첫 물음과 같은 짝이다
		expect(answers.same.mock.calls).toEqual([
			[[{ scene: 'chart', a: LIVE, b: MERGED }, { scene: 'quiet', a: LIVE, b: MERGED }]],
			[[{ scene: 'chart', a: LIVE, b: OLD }, { scene: 'chart', a: LIVE, b: SCENES }]]
		]);
	});

	it('쓰던 버전을 고쳤으면 그 이름표는 앞 모습에 남고, id 는 실험이 이어서 고칠 새 모습에 남는다', async () => {
		const before = deck(row('one', '앞', { takes: [kept('a', '처음'), used('b', { why: '크게 보인다' })] }));
		const after = deck(row('one', '뒤', { takes: [kept('a', '처음'), used('b', { why: '크게 보인다' })] }));
		const { deck: found } = await land(before, after);
		expect(found?.segments[0]?.takes).toEqual([
			kept('a', '처음'), { id: expect.any(String), name: '이름 b', why: '크게 보인다', at: SCENES, ...look('앞') },
			{ id: 'b', name: '버전 3', made: MADE, use: true }
		]);
		expect(new Set(found?.segments[0]?.takes?.map(({ id }) => id)).size).toBe(3);
	});

	it('실험에서 새로 지은 버전을 쓰면 그 이름표는 새 모습의 것이다', async () => {
		const before = deck(row('one', '앞'));
		const after = deck(row('one', '뒤', { takes: [kept('a', '고치던 것'), used('b', { why: '흰 바탕' })] }));
		const { deck: found } = await land(before, after);
		expect(found?.segments[0]?.takes).toEqual([
			kept('a', '고치던 것'), { id: expect.any(String), name: '버전 3', made: MADE, at: SCENES, ...look('앞') }, used('b', { why: '흰 바탕' })
		]);
	});

	it('실험이 버전을 하나만 남겼어도 앞 모습은 남고, 남긴 버전이 그 id 를 이어 갖는다', async () => {
		const before = deck(row('one', '앞', { takes: [kept('a', '처음'), used('b')] }));
		for (const take of ['a', 'b']) {
			const { deck: found } = await land(before, deck(row('one', '뒤', { take })));
			expect(found?.segments[0]).not.toHaveProperty('take');
			expect(found?.segments[0]?.takes).toEqual([
				{ id: expect.any(String), name: '버전 1', made: MADE, at: SCENES, ...look('앞') }, { id: take, name: '버전 2', made: MADE, use: true }
			]);
			expect(['one', 'a', 'b']).not.toContain(found?.segments[0]?.takes?.[0]?.id);
		}
	});

	it('버전이 하나이던 구간에 실험이 다른 버전을 더하고 쓰던 것을 고쳤으면, 첫 이름은 앞 모습에 남는다', async () => {
		for (const [own, more] of [['one', {}], ['b', { take: 'b' }]] as const) {
			const after = deck(row('one', '뒤', { takes: [used(own), kept('x', '옛 모습')] }));
			const { deck: found } = await land(deck(row('one', '앞', more)), after);
			expect(found?.segments[0]?.takes?.map((take) => [take.id === own || take.id === 'x' ? take.id : '새 id', take.name, 'use' in take])).toEqual([
				['새 id', '이름 ' + own, false], [own, '버전 3', true], ['x', '이름 x', false]
			]);
		}
	});
});

describe('짝', () => {
	const pair = (id: string, title: string, name = 'loop'): SegmentJson =>
		row(id, title, { takes: [kept('old', title + ' 처음', { pair: 'first' }), used('now', { pair: name })] });

	it('짝이던 구간이 모두 바뀌면 새 모습끼리도 잇고, 앞 모습으로 돌아가면 함께 돌아간다', async () => {
		const before = deck(pair('one', '앞1'), pair('two', '앞2'), row('three'));
		const { deck: found, segments } = await land(before, deck(pair('one', '뒤1'), pair('two', '뒤2'), row('three')));
		expect(segments).toEqual(['one', 'two']);
		const takes = found?.segments.map((segment) => segment.takes?.map((take) => take.pair));
		const next = takes?.[0]?.[2];
		expect(next).toEqual(expect.any(String));
		expect(['loop', 'first']).not.toContain(next);
		expect(takes).toEqual([['first', 'loop', next], ['first', 'loop', next], undefined]);
		const former = found?.segments[0]?.takes?.[1]?.id ?? '';
		expect(found?.segments[0]?.takes?.map(({ id }) => id)).toEqual(['old', former, 'now']);
		const back = useTakes(found?.segments ?? [], 'one', former, { sceneOf: ({ scene }) => scene, commit: MERGED });
		if ('refused' in back) throw new Error(back.refused);
		expect(back.map((segment) => segment.props['title'])).toEqual(['앞1', '앞2', 'three']);
		const forth = useTakes(back, 'two', back[1]?.takes?.[2]?.id ?? '', { sceneOf: ({ scene }) => scene, commit: MERGED });
		if ('refused' in forth) throw new Error(forth.refused);
		expect(forth.map((segment) => segment.props['title'])).toEqual(['뒤1', '뒤2', 'three']);
	});

	it('하나만 바뀌었거나 짝을 실험에서 풀었으면 잇지 않는다', async () => {
		const before = deck(pair('one', '앞1'), pair('two', '앞2'));
		for (const after of [
			deck(pair('one', '뒤1'), pair('two', '앞2')),
			deck(pair('one', '뒤1'), row('two', '뒤2', { takes: [kept('old', '앞2 처음', { pair: 'first' }), used('now')] }))
		]) {
			const { deck: found } = await land(before, after);
			expect(found?.segments[0]?.takes?.at(-1)).not.toHaveProperty('pair');
			expect(found?.segments[1]?.takes?.at(-1)?.pair).toBe(after.segments[1]?.takes?.at(-1)?.pair);
		}
	});
});

describe('이미 이은 짝', () => {
	const moved = (id: string, title: string, pair?: string): SegmentJson => row(id, title + ' 시안', {
		takes: [kept('now', title, { at: OLD, pair: 'loop' }), kept('edited', '고치던 것'), used('trial', { ...(pair !== undefined && { pair }) })]
	});
	const former = (id: string, title: string): SegmentJson => row(id, title + ' 고침', { takes: [kept('old', title), used('now', { pair: 'loop' })] });

	it.each([
		{ pairs: ['trial', 'trial'], what: '모두' }, { pairs: ['trial', undefined], what: '일부만' }
	])('새로 쓰는 버전에 짝이 $what 있으면 이름을 새로 짓지 않는다', async ({ pairs }) => {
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
