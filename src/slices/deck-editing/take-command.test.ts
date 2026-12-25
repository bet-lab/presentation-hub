/** 명령이 덱의 글에서 버전을 다루는 것을 본다. 장면 코드의 답은 정해 두고, 실제 커밋과 견주는 것은 통합 시험이 본다. */
import { describe, expect, it } from 'vitest';
import { formatDeck, type DeckJson, type KeptTakeJson, type SegmentJson } from './format.wire.ts';
import {
	addSegmentTakes, keepSegmentTakes, labelSegmentTake, listTakes, pairSegmentTakes, removeSegmentTake, useSegmentTake, type SceneCode
} from './take-command.client.ts';
import { lookOf } from './takes.client.ts';

const NOW = 'b'.repeat(40);
const THEN = 'a'.repeat(40);
const scenes = { scenes: [{
	id: 'map', version: 1, name: '지도', kind: 'slide' as const, fields: { label: { kind: 'text' as const, label: '지명', description: null } },
	anchors: [], beats: [0.5], beatDur: 500, continuable: false, variantOf: null
}] };
const row = (id: string, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'map', sceneVersion: 1, seed: 1, props: { label: id }, beats: [], ...more });
const deckOf = (segments: SegmentJson[], more: Partial<DeckJson> = {}): DeckJson =>
	({ v: 1, id: 'talk', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments, ...more });
const kept = (id: string, label: string, more: Partial<KeptTakeJson> = {}): KeptTakeJson =>
	({ id, name: '이름 ' + id, scene: 'map', at: THEN, sceneVersion: 1, seed: 1, props: { label }, beats: [], ...more });
const file = (deck: DeckJson) => ({ deck: { id: deck.id, text: formatDeck(deck) }, scenes });
const counter = () => {
	let at = 0;
	return () => 'new-' + ++at;
};
/** 장면을 고치지 않은 작업 사본 */
const steady: SceneCode = {
	keptAt: async () => ({ commit: NOW }), drawn: async ({ scene }) => ({ scene }), same: async (a, b) => a.scene === b.scene
};
const unsaved: SceneCode = { ...steady, keptAt: async () => ({ problem: '저장하지 않은 변경' }) };
const read = (done: { ok: boolean; text?: string | null }): DeckJson => {
	if (!done.ok || typeof done.text !== 'string') throw new Error(JSON.stringify(done));
	return JSON.parse(done.text);
};
const refusal = (done: { ok: boolean; message?: string }) => done.ok ? null : done.message;

const plain = deckOf([row('a', { notes: '말' }), row('b'), row('c', { part: 'p' })]);
const many = deckOf([
	row('a', { takes: [{ id: 'one', name: '첫 그림', pair: 'p1', use: true }, kept('two', '남긴 글', { name: '흰 배경', pair: 'p2' })] }),
	row('b', { takes: [kept('x', '둘째 옛 글', { pair: 'p2' }), { id: 'y', name: '같은 이름', pair: 'p1', use: true }, kept('z', '셋', { name: '같은 이름' })] }),
	row('c')
]);

describe('버전을 보이기', () => {
	it('버전이 있는 구간만 차례대로 보이고, 구간을 적으면 버전이 없어도 준다', () => {
		const listed = listTakes(file(many).deck);
		expect(listed).toMatchObject({ ok: true, rows: [
			{ segment: { number: 1, id: 'a' }, takes: [
				{ id: 'one', used: true, partners: [{ id: 'y', segment: { number: 2 } }] }, { id: 'two', used: false, partners: [{ id: 'x' }] }
			] },
			{ segment: { number: 2, id: 'b' }, takes: [{ id: 'x' }, { id: 'y' }, { id: 'z', partners: [] }] }
		] });
		expect(listTakes(file(many).deck, 'c')).toMatchObject({ ok: true, rows: [{ segment: { id: 'c' }, takes: [] }] });
		expect(refusal(listTakes(file(many).deck, 'd'))).toContain('d 구간이 없습니다');
	});
});

describe('남기고 이어서 고치기', () => {
	it('이름과 메모는 새 버전이 받고, 다른 구간은 글자 하나 바뀌지 않는다', async () => {
		const done = await keepSegmentTakes(file(plain), ['a'], { name: '시안', why: '더 크게' }, steady, '2026-12-25', counter());
		expect(done).toMatchObject({ ok: true, rows: [{ kept: { id: 'new-1', name: '버전 1' }, next: { id: 'new-2', name: '시안' } }] });
		expect(done.ok && done.text).toBe(formatDeck({ ...plain, segments: [{ ...plain.segments[0], takes: [
			{ ...kept('new-1', 'a', { name: '버전 1', made: '2026-12-25', at: NOW, notes: '말' }) },
			{ id: 'new-2', name: '시안', made: '2026-12-25', why: '더 크게', use: true }
		] }, ...plain.segments.slice(1)] }));
	});

	it('이어진 구간과, 커밋을 정할 수 없는 장면은 거절한다. 이미 묶인 장면은 커밋을 묻지 않는다', async () => {
		expect(refusal(await keepSegmentTakes(file(plain), ['c'], {}, steady, '2026-12-25', counter()))).toContain('part');
		expect(refusal(await keepSegmentTakes(file(plain), ['a'], {}, unsaved, '2026-12-25', counter()))).toBe('저장하지 않은 변경');
		const pinned = deckOf([row('a', { scene: 'map@' + THEN })]);
		const [first] = read(await keepSegmentTakes(file(pinned), ['a'], {}, unsaved, '2026-12-25', counter())).segments;
		expect(first?.takes?.[0]).toMatchObject({ scene: 'map@' + THEN });
		expect(first?.takes?.[0]).not.toHaveProperty('at');
	});
});

describe('버전 바꾸기', () => {
	it('짝까지 바꾸고 무엇을 바꿨는지 준다. 되돌리면 쓰는 모습이 처음과 같다', async () => {
		const done = await useSegmentTake(file(many), 'a', '흰 배경', steady);
		expect(done).toMatchObject({ ok: true, swaps: [
			{ from: { id: 'one' }, to: { id: 'two' }, scene: 'map' }, { from: { id: 'y' }, to: { id: 'x' } }
		] });
		const next = read(done);
		expect(next.segments.map(({ props }) => props.label)).toEqual(['남긴 글', '둘째 옛 글', 'c']);
		const back = read(await useSegmentTake(file(next), 'b', 'y', steady));
		const looks = ({ segments }: DeckJson) => segments.map(lookOf);
		expect(looks(back)).toEqual(looks(many));
	});

	it('코드가 달라졌으면 그 커밋의 장면을 쓰고, 그릴 수 없으면 까닭을 말한다', async () => {
		const changed: SceneCode = { ...steady, drawn: async ({ scene, at }) => ({ scene: at ? `${scene}@${at}` : scene }) };
		expect(read(await useSegmentTake(file(many), 'a', 'two', changed)).segments[0]?.scene).toBe('map@' + THEN);
		const gone: SceneCode = { ...steady, drawn: async () => ({ problem: '커밋이 없습니다.' }) };
		expect(refusal(await useSegmentTake(file(many), 'a', 'two', gone))).toContain('커밋이 없습니다.');
		expect(refusal(await useSegmentTake(file(many), 'a', 'two', unsaved))).toBe('저장하지 않은 변경');
	});

	it('이미 쓰는 버전이면 글이 그대로이고, 겹치는 이름은 id를 보이며 거절한다', async () => {
		expect(await useSegmentTake(file(many), 'a', '첫 그림', unsaved)).toMatchObject({ ok: true, swaps: [], text: formatDeck(many) });
		expect(refusal(await useSegmentTake(file(many), 'b', '같은 이름', steady))).toMatch(/2개.*y, z/);
		expect(refusal(await useSegmentTake(file(many), 'a', '없는 이름', steady))).toContain('없는 이름 버전이 없습니다');
		expect(refusal(await useSegmentTake(file(many), 'c', 'one', steady))).toContain('버전이 없습니다');
	});
});

describe('앞 커밋의 모습을 더하기', () => {
	const old = (deck: DeckJson) => ({ text: formatDeck(deck), short: 'abc', made: '2026-12-01', commit: THEN });
	const add = (deck: DeckJson, from: ReturnType<typeof old>, code = steady, source = 'a') =>
		addSegmentTakes(file(deck), [{ id: 'a', source }], from, {}, code, '2026-12-25', counter());

	it('버전이 없던 구간은 지금 모습이 먼저 버전이 되고, 쓰는 모습은 그대로다', async () => {
		const then = deckOf([row('a', { props: { label: '옛 글' }, notes: '옛 말' })]);
		const done = await add(plain, old(then));
		expect(done).toMatchObject({ ok: true, rows: [{ added: { id: 'new-2', name: '버전 2' }, first: { id: 'new-1', name: '버전 1' } }] });
		expect(read(done).segments[0]).toEqual({ ...plain.segments[0], takes: [
			{ id: 'new-1', name: '버전 1', made: '2026-12-25', use: true },
			kept('new-2', '옛 글', { name: '버전 2', made: '2026-12-01', notes: '옛 말' })
		] });
	});

	it('노트와 코드까지 같은 모습이면 더하지 않는다', async () => {
		expect(await add(plain, old(plain))).toMatchObject({ ok: true, text: file(plain).deck.text, rows: [{ same: { id: 'a', number: 1 } }] });
		const again = deckOf([row('a', { props: { label: '남긴 글' } })]);
		expect(await add(many, old(again))).toMatchObject({ ok: true, text: file(many).deck.text, rows: [{ same: { id: 'two' } }] });
		expect(await add(many, old(again), { ...steady, same: async () => false })).toMatchObject({ ok: true, rows: [{ added: { name: '버전 3' }, first: null }] });
		expect(await add(plain, old(deckOf([row('a', { notes: '다른 말' })])))).toMatchObject({ ok: true, rows: [{ added: {} }] });
	});

	it('비율이 다른 때의 모습에는 그 비율을 적고, 읽을 수 없는 덱과 없는 구간은 까닭을 말한다', async () => {
		const wide = deckOf([row('a', { props: { label: '옛 글' } })], { canvas: { w: 1280, h: 800 } });
		expect(read(await add(plain, old(wide))).segments[0]?.takes?.[1]).toMatchObject({ canvas: { w: 1280, h: 800 } });
		expect(refusal(await add(plain, { ...old(plain), text: '{' }))).toContain('abc 커밋의 talk 덱을 지금 형식으로 읽을 수 없습니다');
		expect(refusal(await add(plain, old(plain), steady, 'z'))).toContain('--segment');
		const newer = old(deckOf([row('a', { props: { gone: 1 }, scene: 'map' })]));
		// 그사이 칸이 바뀐 장면의 옛 모습도 더할 수 있다
		expect(await add(plain, newer)).toMatchObject({ ok: true, rows: [{ added: {} }] });
	});
});

describe('구간을 여럿 적기', () => {
	it('한 번에 남기고 더하며, 하나라도 할 수 없으면 구간마다의 까닭만 준다', async () => {
		const keep = (ids: string[], code = steady) => keepSegmentTakes(file(plain), ids, { name: '시안' }, code, '2026-12-25', counter());
		const done = await keep(['b', 'a']);
		expect(done).toMatchObject({ ok: true, rows: [{ kept: { segment: { id: 'b' } } }, { kept: { segment: { id: 'a' } } }] });
		expect(read(done).segments.map(({ takes }) => takes?.map(({ name }) => name))).toEqual([['버전 1', '시안'], ['버전 1', '시안'], undefined]);
		expect(await keep(['a', 'c', 'z'])).toEqual({ ok: false, message: expect.stringContaining('구간 3개 가운데 2개'), each: [
			expect.stringMatching(/^c · .*\(part\)/), expect.stringMatching(/^z · .*z 구간이 없습니다/)
		] });

		const old = { text: formatDeck(deckOf([row('a', { props: { label: '옛 글' } }), row('b')])), short: 'abc', made: '2026-12-01', commit: THEN };
		const add = (ids: string[]) =>
			addSegmentTakes(file(plain), ids.map((id) => ({ id, source: id })), old, {}, steady, '2026-12-25', counter());
		const added = await add(['a', 'b']);
		// 지금과 같은 모습은 더하지 않고 나머지만 쓴다
		expect(added).toMatchObject({ ok: true, rows: [{ added: { segment: { id: 'a' } } }, { same: { id: 'b' } }] });
		expect(read(added).segments.map(({ takes }) => takes?.length)).toEqual([2, undefined, undefined]);
		expect(await add(['a', 'c'])).toMatchObject({ ok: false, each: [expect.stringMatching(/^c · /)] });
	});

	it('장면 선언이 없어도 남기고 이름표를 고친다. 버전의 규칙은 그대로 보고 칸의 값만 보지 않는다', async () => {
		const bare = (deck: DeckJson) => ({ ...file(deck), scenes: { scenes: [] } });
		expect(read(await keepSegmentTakes(bare(plain), ['a'], {}, steady, '2026-12-25', counter())).segments[0]?.takes).toHaveLength(2);
		expect(labelSegmentTake(bare(many), 'a', 'two', { name: '새 이름' })).toMatchObject({ ok: true });
		const odd = deckOf([{ ...many.segments[0] ?? row('a'), props: { label: 3 } }]);
		expect(labelSegmentTake(file(odd), 'a', 'two', { name: '새 이름' })).toMatchObject({ ok: false });
		expect(labelSegmentTake(bare(odd), 'a', 'two', { name: '새 이름' })).toMatchObject({ ok: true });
		const twice = deckOf([row('a', { takes: [{ id: 'one', name: '하나', use: true }, { id: 'one', name: '둘', use: true }] })]);
		expect(labelSegmentTake(bare(twice), 'a', 'one', { name: '새 이름' })).toMatchObject({ ok: false });
	});
});

describe('이름표', () => {
	it('이름과 메모를 바꾸고, 메모를 비우면 지운다', () => {
		const named = labelSegmentTake(file(many), 'a', 'two', { name: '새 이름', why: '까닭' });
		expect(named).toMatchObject({ ok: true, before: { name: '흰 배경' }, after: { name: '새 이름' } });
		expect(read(labelSegmentTake(file(read(named)), 'a', '새 이름', { why: '' })).segments[0]?.takes?.[1]).not.toHaveProperty('why');
	});

	it('겹치지 않는 짝 이름을 짓고, 다른 짝에서 옮긴 버전과 짝을 잃은 버전을 알린다', () => {
		const names = ['p2', 'p2', 'p3'];
		const taken = deckOf(many.segments.map((segment) => segment.id === 'c' ? row('c', { takes: [
			{ id: 'k', name: '셋째', pair: 'pair-p2', use: true }, kept('m', '옛 셋째')
		] }) : segment));
		const done = pairSegmentTakes(file(taken), [{ segment: 'a', take: 'two' }, { segment: 'c', take: 'm' }], false, () => names.shift() ?? '');
		expect(done).toMatchObject({ ok: true, moved: [{ id: 'two' }], lonely: [{ id: 'x' }], uneven: false });
		const { segments } = read(done);
		expect([segments[0]?.takes?.[1]?.pair, segments[2]?.takes?.[1]?.pair]).toEqual(['pair-p3', 'pair-p3']);
		expect(segments[1]).toEqual(many.segments[1]);
	});

	it('이미 짝이면 그대로 두고, --off는 빼고, 같은 구간의 두 버전은 거절한다', () => {
		const pair = (wanted: [string, string][], off = false) =>
			pairSegmentTakes(file(many), wanted.map(([segment, take]) => ({ segment, take })), off, counter());
		expect(pair([['a', 'two'], ['b', 'x']])).toMatchObject({ ok: true, text: formatDeck(many), moved: [] });
		expect(pair([['a', 'one'], ['b', 'x']])).toMatchObject({ ok: true, uneven: true, moved: [{ id: 'one' }, { id: 'x' }] });
		expect(pair([['a', 'one'], ['a', 'two']])).toMatchObject({ ok: false, message: expect.stringContaining('서로 다른 구간') });
		const off = pair([['a', 'two']], true);
		expect(off).toMatchObject({ ok: true, lonely: [{ id: 'x' }] });
		expect(read(off).segments[0]?.takes?.[1]).not.toHaveProperty('pair');
	});

	it('쓰는 버전은 지우지 않고, 하나만 남으면 버전이 없는 구간이 된다', () => {
		expect(refusal(removeSegmentTake(file(many), 'a', 'one'))).toContain('쓰고 있는');
		const done = removeSegmentTake(file(many), 'a', 'two');
		expect(done).toMatchObject({ ok: true, last: true, lonely: [{ id: 'x' }, { id: 'y' }] });
		expect(read(done).segments[0]).toEqual(row('a'));
		expect(removeSegmentTake(file(many), 'b', 'z')).toMatchObject({ ok: true, last: false });
	});
});
