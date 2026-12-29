/**
 * 실험을 라이브에 합칠 때 그림이 달라진 구간마다 쓰던 모습이 버전으로 남는지 본다. 저장소, 쓰기 차례, 합치기, 장면 코드 견주기는 실제이고
 * 세대를 짓고 여는 자리만 시험이 정한다(changes-fixture). 막혔을 때와 올린 뒤는 land-takes-after.test.ts 가 본다.
 */
import { describe, expect, it } from 'vitest';
import { keepTake, useTakes, type SegmentJson } from '../../src/slices/deck-editing/index.server.ts';
import { inHubScenes, listedFiles, neededPins } from '../../src/slices/stage-build/pinned-scenes.server.ts';
import { HUB } from '../helpers/build.ts';
import { sceneSvelte, sceneTs } from '../helpers/pinned.ts';
import { deck, openChanges, segment } from './changes-fixture.ts';
import { format, path } from './deck-save-fixture.ts';
import { liveDeck, names, parents, standClock, workDeck } from './land-takes-fixture.ts';

standClock();

const scenes = {
	'scenes/_shared/shape.ts': 'export const drawn = (n: number) => n + 1;\n',
	'scenes/card/scene.ts': sceneTs('card'),
	'scenes/card/Scene.svelte': sceneSvelte('앞 카드', "import { drawn } from '../_shared/shape.ts';\n\tvoid drawn(1);"),
	'scenes/note/scene.ts': sceneTs('note'), 'scenes/note/Scene.svelte': sceneSvelte('쪽지')
};
const drawing = () => deck(segment('a', 'a', { scene: 'card' }), segment('b', 'b', { scene: 'note' }), segment('c'));

describe('남기는 것', { timeout: 120_000 }, () => {
	it('앞당기기로 합쳐지는 실험도 값을 고친 구간의 앞 모습을 담아 두 부모를 가진 커밋 하나로 올리고, 다시 올려도 늘지 않는다', async () => {
		const f = await openChanges();
		const [live, scenesAt] = [await f.tip(f.git), await f.tip(f.git)];
		await f.edit({ [path]: format(deck(segment('a', '고침'), segment('b', 'b', { notes: '노트만' }), segment('c'), segment('d'))) });
		const source = await f.tip();
		const { status, body } = await f.land();
		const head = await f.tip(f.git);
		expect({ status, body }).toEqual({ status: 200, body: { state: 'landed', head, kept: [{ deck: 'book', segments: ['a'] }] } });
		expect(await parents(f)).toEqual([live, source]);
		expect(f.checked).toEqual([head]);
		expect(await f.git('status', '--porcelain')).toBe('');
		const after = await liveDeck(f);
		expect(names(after)).toEqual({ a: ['12/26 반영 전', '버전 1*'] });
		expect(after.segments[0].props).toEqual({ title: '고침' });
		const [former, now] = after.segments[0].takes ?? [];
		expect(former).toMatchObject({ made: '2026-12-26', at: scenesAt, props: { title: 'a' } });
		expect(now).toEqual({ id: 'a', name: '버전 1', made: former.made, use: true });
		expect(await f.land()).toEqual({ status: 200, body: { state: 'unchanged', head } });
		expect(await liveDeck(f)).toEqual(after);
	});

	it('갈라진 이력에서는 실험이 고친 구간에만 남고, 그 사이 라이브에서만 고친 구간에는 남지 않는다', async () => {
		const f = await openChanges();
		await f.edit({ [path]: format(deck(segment('a', '고침'), segment('b'), segment('c'))) });
		await f.commitLive({ [path]: format(deck(segment('a'), segment('b'), segment('c', '라이브'))) });
		const before = [await f.tip(f.git), await f.tip()];
		expect((await f.land()).body.kept).toEqual([{ deck: 'book', segments: ['a'] }]);
		expect(await parents(f)).toEqual(before);
		const after = await liveDeck(f);
		expect(after.segments.map(({ props }) => props.title)).toEqual(['고침', 'b', '라이브']);
		expect(names(after)).toEqual({ a: ['12/26 반영 전', '버전 1*'] });
	});

	it('장면 코드만 달라진 구간은 그려 보고, 그림이 같으면 남기지 않는다. 값만 고친 반영에서는 그려 보지 않는다', async () => {
		const f = await openChanges(drawing(), scenes);
		await f.edit({ [path]: format(deck(segment('a', '고침', { scene: 'card' }), segment('b', 'b', { scene: 'note' }), segment('c'))) });
		expect((await f.land()).body.kept).toEqual([{ deck: 'book', segments: ['a'] }]);
		expect(f.pictures.asked).toEqual([]);

		f.pictures.same.push('a');
		await f.edit({ 'scenes/_shared/shape.ts': 'export const drawn = (n: number) => 1 + n;\n', 'scenes/note/Scene.svelte': sceneSvelte('새 쪽지') });
		const before = names(await liveDeck(f));
		expect((await f.land()).body.kept).toEqual([{ deck: 'book', segments: ['b'] }]);
		expect(f.pictures.asked).toEqual(['a', 'b']);
		expect(names(await liveDeck(f))).toEqual({ ...before, b: ['12/26 반영 전', '버전 1*'] });
	});

	it('남길 것이 없으면 합친 결과가 전과 같다', async () => {
		const f = await openChanges();
		await f.edit({ [path]: format(deck(segment('a', 'a', { notes: '말할 것', enter: { kind: 'fade' } }), segment('b'), segment('c'))) });
		const source = await f.tip();
		expect(await f.land()).toEqual({ status: 200, body: { state: 'landed', head: source } });
		expect(await f.tip(f.git)).toBe(source);

		await f.edit({ 'notes.txt': '실험\n' });
		await f.commitLive({ 'other.txt': '라이브\n' });
		const both = [await f.tip(f.git), await f.tip()];
		const tree = (await f.git('merge-tree', '--write-tree', ...both)).trim();
		expect(Object.keys((await f.land()).body)).toEqual(['state', 'head']);
		expect(await parents(f)).toEqual(both);
		expect((await f.git('rev-parse', 'HEAD^{tree}')).trim()).toBe(tree);
	});

	it('장면 코드를 제자리에서 고치면 그 장면의 구간에 남고, 남긴 버전으로 바꾸면 고치기 전의 장면이 나온다', async () => {
		const f = await openChanges(drawing(), scenes);
		const old = (await f.git('log', '-1', '--format=%H', '--', 'scenes')).trim();
		await f.commitLive({ 'notes.txt': '장면을 고치지 않은 커밋\n' });
		expect(await f.tip(f.git)).not.toBe(old);
		await f.edit({ 'scenes/card/Scene.svelte': sceneSvelte('새 카드') });
		expect((await f.land()).body.kept).toEqual([{ deck: 'book', segments: ['a'] }]);
		const after = await liveDeck(f);
		expect(after.segments[0]).toMatchObject({ scene: 'card', takes: [{ scene: 'card', at: old }, { name: '버전 1', use: true }] });

		// 라이브의 덱에서 앞 버전으로 바꾸면 묶은 이름이 되고, 그 이름은 지금 코드와 달라 따로 짓는다
		const files = new Map((await f.git('ls-tree', '-r', 'HEAD', '--', 'scenes')).trim().split('\n').map((line) => {
			const [entry, file] = line.split('\t');
			return [file.slice('scenes/'.length), entry.split(' ')[2]] as const;
		}));
		const [take] = after.segments[0].takes ?? [];
		const pin = `card@${old}`;
		expect(await neededPins({ repository: f.root, written: [], kept: [pin] }, listedFiles(files), inHubScenes(HUB)))
			.toEqual([{ name: pin, written: false, problem: null }]);
		const back = useTakes(after.segments, 'a', take.id, {
			commit: await f.tip(f.git), sceneOf: ({ scene, at }) => (at === undefined ? scene : scene + '@' + at)
		});
		if ('refused' in back) throw new Error(back.refused);
		expect(back[0]).toMatchObject({ scene: pin, props: { title: 'a' } });
		expect(await f.git('show', `${old}:scenes/card/Scene.svelte`)).toBe(scenes['scenes/card/Scene.svelte']);
	});

	it('함께 쓰는 파일에 쓰지 않는 함수를 더하면 남지 않고, 부르는 함수를 고치면 그 장면의 구간에만 남는다', async () => {
		const f = await openChanges(drawing(), scenes);
		const shared = 'scenes/_shared/shape.ts';
		await f.edit({ [shared]: scenes[shared] + 'export const other = (n: number) => n * 2;\n' });
		const source = await f.tip();
		expect((await f.land()).body).toEqual({ state: 'landed', head: source });
		await f.edit({ [shared]: 'export const drawn = (n: number) => n + 2;\nexport const other = (n: number) => n * 2;\n' });
		expect((await f.land()).body.kept).toEqual([{ deck: 'book', segments: ['a'] }]);
	});

	it('에이전트가 앞 모습을 스스로 남겼거나 있던 버전으로 바꿨으면 늘지 않는다', async () => {
		const f = await openChanges();
		const own = keepTake(segment('a'), 'one', '2026-12-25', await f.tip(f.git));
		if (!own) throw new Error('버전을 남기지 못했습니다.');
		await f.edit({ [path]: format(deck({ ...own, props: { title: '고침' } }, segment('b'), segment('c'))) });
		const source = await f.tip();
		expect((await f.land()).body).toEqual({ state: 'landed', head: source });
		const back = useTakes((await liveDeck(f)).segments, 'a', 'one', { commit: source, sceneOf: ({ scene }) => scene });
		if ('refused' in back) throw new Error(back.refused);
		await f.edit({ [path]: format(deck(...back)) });
		expect((await f.land()).body).toEqual({ state: 'landed', head: await f.tip() });
		expect(names(await liveDeck(f))).toEqual({ a: ['버전 1*', '버전 2'] });
	});

	it('쓰던 버전을 고치면 이름과 짝은 그대로이고, 짝이던 구간을 함께 고쳤을 때만 앞 모습끼리도 잇는다', async () => {
		const paired = (id: string, title = id): SegmentJson => segment(id, title, { takes: [
			{ id: 'old', name: '첫 안', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '첫 ' + id }, beats: [] },
			{ id: 'now', name: '둘째 안', pair: 'both', use: true }
		] });
		const f = await openChanges(deck(paired('a'), paired('b'), segment('c')));
		await f.edit({ [path]: format(deck(paired('a', '고침'), paired('b', '고침'), segment('c'))) });
		expect((await f.land()).body.kept).toEqual([{ deck: 'book', segments: ['a', 'b'] }]);
		const { segments: [a, b] } = await liveDeck(f);
		expect(names(await liveDeck(f))).toEqual({ a: ['첫 안', '12/26 반영 전', '둘째 안*'], b: ['첫 안', '12/26 반영 전', '둘째 안*'] });
		const former = a.takes?.[1].pair;
		expect(former).toMatch(/^[0-9a-f]{8}$/);
		expect([a, b].map(({ takes }) => takes?.map(({ pair }) => pair))).toEqual([[undefined, former, 'both'], [undefined, former, 'both']]);
		await f.command('catchup');
		const next = await workDeck(f);
		await f.edit({ [path]: format({ ...next, segments: next.segments.map((row) => (row.id === 'a' ? { ...row, props: { title: '또' } } : row)) }) });
		await f.land();
		const again = await liveDeck(f);
		expect(names(again)).toMatchObject({ a: ['첫 안', '12/26 반영 전', '12/26 반영 전 (2)', '둘째 안*'] });
		expect(again.segments[0].takes?.map(({ pair }) => pair)).toEqual([undefined, former, undefined, 'both']);
	});

	it('이어진 구간에는 남지 않고, 비율이 바뀐 덱과 한도를 넘는 덱은 까닭을 알린다', async () => {
		const f = await openChanges(deck(segment('a', 'a', { part: '묶음' }), segment('b', 'b', { part: '묶음' }), segment('c')));
		await f.edit({ [path]: format(deck(segment('a', '고침', { part: '묶음' }), segment('b', 'b', { part: '묶음' }), segment('c'))) });
		expect((await f.land()).body).toEqual({ state: 'landed', head: await f.tip() });
		await f.edit({ [path]: format({ ...deck(segment('a', '또'), segment('c')), canvas: { w: 1280, h: 800 } }) });
		expect((await f.land()).body).toEqual({
			state: 'landed', head: await f.tip(), unkept: [{ deck: 'book', message: expect.stringContaining('비율') }]
		});
		const long = 'ㄱ'.repeat(100 * 1024);
		await f.edit({ [path]: format({ ...deck(segment('a', long), segment('c')), canvas: { w: 1280, h: 800 } }) });
		expect((await f.land()).body.kept).toEqual([{ deck: 'book', segments: ['a'] }]);
		await f.command('catchup');
		const { segments: [a, c], ...rest } = await workDeck(f);
		await f.edit({ [path]: format({ ...rest, segments: [{ ...a, props: { title: long.slice(1) } }, c] }) });
		expect((await f.land()).body).toEqual({
			state: 'landed', head: await f.tip(), unkept: [{ deck: 'book', message: expect.stringContaining('512 KiB') }]
		});
	});
});
