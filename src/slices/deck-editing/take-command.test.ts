/** 명령이 덱의 글에서 버전을 다루는 것을 본다. 장면 코드의 답은 정해 두고, 실제 커밋과 견주는 것은 통합 시험이 본다. */
import { describe, expect, it } from 'vitest';
import { formatDeck, type DeckJson, type KeptTakeJson, type SegmentJson } from './format.wire.ts';
import {
	addSegmentTakes, keepSegmentTakes, labelSegmentTake, listTakes, mergeSegmentTakes, pairSegmentTakes, removeSegmentTakes,
	splitSegmentTake, useSegmentTake,
	type Pins, type SceneCode
} from './take-command.client.ts';
import { lookOf } from './takes.client.ts';

const NOW = 'b'.repeat(40);
const THEN = 'a'.repeat(40);
const map = {
	id: 'map', version: 1, name: '지도', kind: 'slide' as const, fields: { label: { kind: 'text' as const, label: '지명', description: null } },
	anchors: [], beats: [0.5], beatDur: 500, continuable: false, variantOf: null
};
const OLD = 'map@' + THEN;
type Generation = Pins & { scenes: (typeof map)[] };
/** 남긴 버전의 코드가 지금 장면과 같은 세대 */
const settled: Generation = { scenes: [map], failedPins: [], samePins: [OLD] };
const generation = (more: Partial<Generation>): Generation => ({ ...settled, samePins: [], ...more });
const row = (id: string, more: Partial<SegmentJson> = {}): SegmentJson =>
	({ id, scene: 'map', sceneVersion: 1, seed: 1, props: { label: id }, beats: [], ...more });
const deckOf = (segments: SegmentJson[], more: Partial<DeckJson> = {}): DeckJson =>
	({ v: 1, id: 'talk', title: '덱', canvas: { w: 1280, h: 720 }, theme: 'default', segments, ...more });
const kept = (id: string, label: string, more: Partial<KeptTakeJson> = {}): KeptTakeJson =>
	({ id, name: '이름 ' + id, scene: 'map', at: THEN, sceneVersion: 1, seed: 1, props: { label }, beats: [], ...more });
const file = (deck: DeckJson, { scenes, ...pins }: Generation = settled) =>
	({ deck: { id: deck.id, text: formatDeck(deck) }, scenes: { scenes }, pins });
const counter = () => {
	let at = 0;
	return () => 'new-' + ++at;
};
/** 배선은 재생의 규칙을 넘긴다. 그 규칙을 시험에 필요한 만큼만 흉내 낸다 */
const drawnScene: SceneCode['drawnScene'] = ({ scene, at }, { scenes, failedPins }) => {
	const pinned = `${scene}@${at}`;
	if (at === undefined || scene.includes('@')) return scene;
	if (pinned in scenes) return pinned;
	return scene in scenes && !failedPins.some(({ name }) => name === pinned) ? scene : null;
};
/** 장면을 고치지 않은 작업 사본 */
const steady: SceneCode = {
	drawnScene, keptAt: async () => ({ commit: NOW }), missing: async () => null, same: async (a, b) => a.scene === b.scene
};
/** 파일로 견주면 그때와 지금이 다른 작업 사본 */
const changed: SceneCode = { ...steady, same: async (a, b) => a.scene === b.scene && a.at === b.at };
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
	it('이름과 메모는 이어서 고칠 버전이 받고, 다른 구간은 글자 하나 바뀌지 않는다', async () => {
		const done = await keepSegmentTakes(file(plain), ['a'], { name: '시안', why: '더 크게' }, steady, '2026-12-25', counter());
		expect(done).toMatchObject({ ok: true, rows: [{ kept: { id: 'new-1', name: '버전 1' }, next: { id: 'a', name: '시안' } }] });
		expect(done.ok && done.text).toBe(formatDeck({ ...plain, segments: [{ ...plain.segments[0], takes: [
			{ ...kept('new-1', 'a', { name: '버전 1', made: '2026-12-25', at: NOW, notes: '말' }) },
			{ id: 'a', name: '시안', made: '2026-12-25', why: '더 크게', use: true }
		] }, ...plain.segments.slice(1)] }));
	});

	it('버전이 있던 구간에서도 이어서 고치는 버전이 id를 지키고, 남긴 모습이 앞 이름과 새 id를 갖는다', async () => {
		const done = await keepSegmentTakes(file(many), ['a'], { name: '시안' }, steady, '2026-12-25', counter());
		expect(done).toMatchObject({ ok: true, rows: [{ kept: { id: 'new-1', name: '첫 그림' }, next: { id: 'one', name: '시안' } }] });
		expect(read(done).segments[0]?.takes).toMatchObject([
			{ id: 'new-1', name: '첫 그림', pair: 'p1', at: NOW }, { id: 'one', name: '시안', use: true }, { id: 'two', name: '흰 배경' }
		]);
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

	it('허브의 세대가 그 커밋의 장면을 지었으면 그것을, 지금과 같다고 했으면 지금 장면을 쓴다', async () => {
		const use = async (now: Generation, code: SceneCode) => read(await useSegmentTake(file(many, now), 'a', 'two', code)).segments[0]?.scene;
		// 파일만 견준 답과 달라도 세대의 답이 앞선다
		expect(await use(generation({ scenes: [map, { ...map, id: OLD }] }), steady)).toBe(OLD);
		expect(await use(generation({ samePins: [OLD] }), changed)).toBe('map');
	});

	it('짓지 못한 장면이면 허브가 준 까닭을, 물러날 모습을 남길 수 없으면 그 까닭을 말한다', async () => {
		const failed = generation({ failedPins: [{ name: OLD, message: '.css 파일이 지금 장면의 것과 다릅니다.' }] });
		expect(refusal(await useSegmentTake(file(many, failed), 'b', 'z', steady)))
			.toMatch(/^2번 .*「같은 이름」 버전을 쓸 수 없습니다\. \.css 파일이 지금 장면의 것과 다릅니다\.$/);
		expect(refusal(await useSegmentTake(file(many), 'a', 'two', unsaved))).toBe('저장하지 않은 변경');
	});

	it('세대가 모르는 버전은 파일을 견주어, 같으면 지금 장면을 쓰고 다르면 저장을 먼저 하라고 한다', async () => {
		const use = (code: SceneCode) => useSegmentTake(file(many, generation({})), 'b', 'z', code);
		expect(read(await use(steady)).segments[1]?.scene).toBe('map');
		expect(refusal(await use(changed))).toMatch(/hub save를 먼저 /);
		expect(refusal(await use({ ...changed, missing: async () => '커밋이 없습니다.' }))).toContain('커밋이 없습니다.');
	});

	it('세대에 없는 장면이나 더 새로운 판으로 만든 모습은 쓰지 않는다', async () => {
		const other = deckOf([row('a', { takes: [
			{ id: 'now', name: '지금', use: true }, kept('gone', '글', { scene: 'gone', at: undefined }), kept('tied', '글', { scene: 'gone@' + THEN, at: undefined }),
			kept('left', '글', { scene: 'gone' }), kept('ahead', '글', { sceneVersion: 2 })
		] })]);
		const use = async (take: string, now: Generation = settled) => refusal(await useSegmentTake(file(other, now), 'a', take, steady));
		expect(await use('gone')).toContain('gone 장면이 없습니다');
		expect(await use('left')).toContain('gone 장면이 없습니다');
		expect(await use('tied')).toContain('hub save를 먼저 ');
		expect(await use('tied', generation({ failedPins: [{ name: 'gone@' + THEN, message: '커밋에 없습니다.' }] }))).toContain('커밋에 없습니다.');
		expect(await use('ahead')).toMatch(/판\(2\).*판\(1\).*새것/);
	});

	it('지금과 같다고 한 장면을 저장하지 않고 고쳤으면 바꾸지 않는다. 물러날 모습이 커밋에 묶여 있어도 같다', async () => {
		const tied = deckOf([row('a', { scene: OLD, takes: [{ id: 'now', name: '지금', use: true }, kept('two', '글', { at: NOW })] })]);
		const now = generation({ scenes: [map, { ...map, id: OLD }], samePins: ['map@' + NOW] });
		expect(refusal(await useSegmentTake(file(tied, now), 'a', 'two', unsaved))).toContain('저장하지 않은 변경');
		expect(read(await useSegmentTake(file(tied, now), 'a', 'two', steady)).segments[0]).toMatchObject({ scene: 'map', takes: [{ scene: OLD }, { use: true }] });
	});

	it('짝 하나라도 그릴 수 없으면 아무것도 바꾸지 않고 어느 구간인지 말한다', async () => {
		const pair = deckOf([many.segments[0] ?? row('a'), row('b', { takes: [
			kept('x', '글', { pair: 'p2', at: NOW }), { id: 'y', name: '지금', use: true }
		] })]);
		const failed = generation({ samePins: [OLD], failedPins: [{ name: 'map@' + NOW, message: '짓지 못했습니다.' }] });
		expect(await useSegmentTake(file(pair, failed), 'a', 'two', steady)).toEqual({
			ok: false, message: expect.stringContaining('구간 2개 가운데 1개'), each: [expect.stringMatching(/^b · 2번 .*「이름 x」 버전을 쓸 수 없습니다\. 짓지 못했습니다\./)]
		});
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
	const add = (deck: DeckJson, from: ReturnType<typeof old>, code = steady, source = 'a', now?: Generation) =>
		addSegmentTakes(file(deck, now), [{ id: 'a', source }], from, {}, code, '2026-12-25', counter());

	it('버전이 없던 구간은 지금 모습이 먼저 버전이 되고, 쓰는 모습은 그대로다', async () => {
		const then = deckOf([row('a', { props: { label: '옛 글' }, notes: '옛 말' })]);
		const done = await add(plain, old(then));
		expect(done).toMatchObject({ ok: true, rows: [{ added: { id: 'new-1', name: '버전 2' }, first: { id: 'a', name: '버전 1' } }] });
		expect(read(done).segments[0]).toEqual({ ...plain.segments[0], takes: [
			{ id: 'a', name: '버전 1', made: '2026-12-25', use: true },
			kept('new-1', '옛 글', { name: '버전 2', made: '2026-12-01', notes: '옛 말' })
		] });
	});

	it('노트와 코드까지 같은 모습이면 더하지 않는다', async () => {
		expect(await add(plain, old(plain))).toMatchObject({ ok: true, text: file(plain).deck.text, rows: [{ same: { id: 'a', number: 1 } }] });
		const again = deckOf([row('a', { props: { label: '남긴 글' } })]);
		expect(await add(many, old(again))).toMatchObject({ ok: true, text: file(many).deck.text, rows: [{ same: { id: 'two' } }] });
		expect(await add(many, { ...old(again), commit: NOW }, changed)).toMatchObject({ ok: true, rows: [{ added: { name: '버전 3' }, first: null }] });
		expect(await add(plain, old(deckOf([row('a', { notes: '다른 말' })])))).toMatchObject({ ok: true, rows: [{ added: {} }] });
	});

	it('파일이 달라도 세대가 두 커밋을 모두 지금과 같다고 했으면 같은 코드로 보고 더하지 않는다', async () => {
		const again = { ...old(deckOf([row('a', { props: { label: '남긴 글' } })])), commit: NOW };
		const both = generation({ samePins: [OLD, 'map@' + NOW] });
		expect(await add(many, again, changed, 'a', both)).toMatchObject({ ok: true, rows: [{ same: { id: 'two' } }] });
		expect(await add(plain, { ...old(plain), commit: NOW }, changed, 'a', both)).toMatchObject({ ok: true, rows: [{ same: { id: 'a' } }] });
		// 장면을 저장하지 않고 고친 동안에는 세대의 답이 지금 코드의 것이 아니다
		const editing: SceneCode = { ...changed, keptAt: async () => ({ problem: '저장하지 않은 변경' }) };
		expect(await add(many, again, editing, 'a', both)).toMatchObject({ ok: true, rows: [{ added: { name: '버전 3' } }] });
	});

	it('짓지 못했거나 그 커밋에 없는 장면은 까닭을 말하고, 아직 짓지 않은 장면은 더한다', async () => {
		const then = old(deckOf([row('a', { props: { label: '옛 글' } })]));
		const failed = generation({ failedPins: [{ name: OLD, message: '짓지 못했습니다.' }] });
		expect(refusal(await add(plain, then, steady, 'a', failed))).toBe('짓지 못했습니다.');
		expect(refusal(await add(plain, then, { ...changed, missing: async () => '커밋에 없습니다.' }, 'a', generation({})))).toBe('커밋에 없습니다.');
		expect(await add(plain, then, changed, 'a', generation({}))).toMatchObject({ ok: true, rows: [{ added: {} }] });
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
		const bare = (deck: DeckJson) => file(deck, generation({ scenes: [] }));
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
		// 짝의 일부만 적으면 적은 것끼리 새 짝이 된다
		const three = deckOf([...many.segments.slice(0, 2), row('c', { takes: [{ id: 'k', name: '셋째', use: true }, kept('m', '옛 셋째', { pair: 'p2' })] })]);
		const part = pairSegmentTakes(file(three), [{ segment: 'a', take: 'two' }, { segment: 'b', take: 'x' }], false, counter());
		expect(part).toMatchObject({ ok: true, moved: [{ id: 'two' }, { id: 'x' }], lonely: [{ id: 'm' }] });
		const names = read(part).segments.map(({ takes }) => takes?.flatMap(({ id, pair }) => ['two', 'x', 'm'].includes(id) ? [pair] : [])[0]);
		expect(names).toEqual([names[1], expect.stringMatching(/^pair-/), 'p2']);
		const off = pair([['a', 'two']], true);
		expect(off).toMatchObject({ ok: true, lonely: [{ id: 'x' }] });
		expect(read(off).segments[0]?.takes?.[1]).not.toHaveProperty('pair');
	});

	it('쓰는 버전은 지우지 않고, 하나만 남으면 목록 대신 그 버전의 id 를 적는다', () => {
		const remove = (...wanted: [string, string][]) => removeSegmentTakes(file(many), wanted.map(([segment, take]) => ({ segment, take })));
		expect(refusal(remove(['a', 'one']))).toContain('쓰고 있는');
		const done = remove(['a', 'two']);
		expect(done).toMatchObject({ ok: true, single: [{ id: 'a' }], lonely: [{ id: 'x' }, { id: 'y' }] });
		expect(read(done).segments[0]).toEqual({ ...row('a'), take: 'one' });
		expect(remove(['b', 'z'])).toMatchObject({ ok: true, single: [], removed: [{ id: 'z' }] });
	});

	it('여러 구간의 버전을 한 번에 지운다. 같은 것을 두 번 적어도 되고, 하나라도 지울 수 없으면 그대로 둔다', () => {
		const remove = (...wanted: [string, string][]) => removeSegmentTakes(file(many), wanted.map(([segment, take]) => ({ segment, take })));
		const done = remove(['a', 'two'], ['b', 'z'], ['a', '흰 배경']);
		expect(done).toMatchObject({ ok: true, removed: [{ segment: { id: 'a' }, id: 'two' }, { segment: { id: 'b' }, id: 'z' }], single: [{ id: 'a' }] });
		expect(read(done).segments[1]?.takes?.map(({ id }) => id)).not.toContain('z');
		expect(remove(['a', 'one'], ['b', 'z'], ['b', 'none'])).toMatchObject({
			ok: false, message: 'talk 덱의 버전 3개 가운데 2개를 할 수 없어 아무것도 쓰지 않았습니다.',
			each: [expect.stringMatching(/^a one · .*쓰고 있는/), expect.stringMatching(/^b none · .*버전이 없습니다/)]
		});
	});
});

describe('구간을 버전으로 합치고 꺼내기', () => {
	const DAY = '2026-12-27';
	const four = deckOf([row('a'), row('b', { notes: '말' }), row('c'), row('d', { part: 'p' })]);

	it('남길 구간을 뒤에 적어도 그 자리와 모습이 남고, 물러난 모습에 지금 커밋을 적는다', async () => {
		const runs = [{ id: 'short', name: '요약', segments: ['b', 'd', 'a'] }];
		const done = await mergeSegmentTakes(file({ ...four, runs }), 'c', ['a', 'b'], steady, DAY);
		expect(read(done).runs).toEqual([{ ...runs[0], segments: ['c', 'd'] }]);
		expect(done).toMatchObject({ ok: true, places: [{ number: 3, id: 'c' }, { number: 1, id: 'a' }, { number: 2, id: 'b' }], takes: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] });
		expect(read(done).segments).toEqual([
			row('c', { takes: [
				{ id: 'a', name: '버전 1', made: DAY, at: NOW, ...lookOf(row('a')) }, { id: 'b', name: '버전 2', made: DAY, at: NOW, ...lookOf(row('b', { notes: '말' })) },
				{ id: 'c', name: '버전 3', made: DAY, use: true }
			] }), row('d', { part: 'p' })
		]);
	});

	it('장면마다 커밋이 다르면 물러난 모습마다 제 장면의 커밋을 적는다', async () => {
		const other = { ...map, id: 'chart' };
		const mixed = deckOf([row('a'), row('b'), row('c', { scene: 'chart' })]);
		const code: SceneCode = { ...steady, keptAt: async (scene) => ({ commit: scene === 'map' ? NOW : THEN }) };
		const done = await mergeSegmentTakes(file(mixed, { ...settled, scenes: [map, other] }), 'a', ['b', 'c'], code, DAY);
		expect(read(done).segments[0].takes).toMatchObject([{ id: 'a' }, { id: 'b', at: NOW }, { id: 'c', at: THEN }]);
	});

	it('없는 구간, 이어진 구간, 저장하지 않은 장면은 까닭마다 적어 거절한다', async () => {
		expect(await mergeSegmentTakes(file(four), 'a', ['x', 'd'], steady, DAY)).toMatchObject({
			ok: false, each: [expect.stringContaining('x 구간이 없습니다'), expect.stringContaining('(part)')]
		});
		expect(await mergeSegmentTakes(file(four), 'a', ['b'], unsaved, DAY)).toMatchObject({ ok: false, each: [expect.stringContaining('저장하지 않은 변경')] });
	});

	it('합친 것을 하나씩 꺼내면 처음 덱이 된다', async () => {
		const pins = generation({ samePins: ['map@' + NOW] });
		const merged = read(await mergeSegmentTakes(file(four), 'a', ['b', 'c'], steady, DAY));
		const second = await splitSegmentTake(file(merged, pins), 'a', '버전 3', steady, counter());
		expect(second).toMatchObject({ ok: true, from: { name: '버전 3' }, to: { number: 2, id: 'c' }, single: false });
		const first = await splitSegmentTake(file(read(second), pins), 'a', 'b', steady, counter());
		expect(first).toMatchObject({ ok: true, to: { number: 2, id: 'b' }, single: true });
		expect(read(first)).toEqual(four);
	});

	it('꺼낸 버전과 짝이던 버전이 혼자 남으면 알린다', async () => {
		expect(await splitSegmentTake(file(many), 'a', 'two', steady, counter())).toMatchObject({ ok: true, lonely: [{ id: 'x' }, { id: 'y' }] });
	});

	it('쓰는 버전과 그릴 수 없는 버전은 꺼내지 않는다', async () => {
		expect(refusal(await splitSegmentTake(file(many), 'a', 'one', steady, counter()))).toContain('쓰고 있는');
		const failed = generation({ failedPins: [{ name: OLD, message: '짓지 못했다' }] });
		expect(refusal(await splitSegmentTake(file(many, failed), 'a', 'two', steady, counter()))).toContain('짓지 못했다');
	});
});
