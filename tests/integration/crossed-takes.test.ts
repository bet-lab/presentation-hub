/** 라이브와 실험이 한 구간에서 서로 다른 버전을 쓰는 동안 합치면, 한 버전에 고친 것이 다른 버전에 붙지 않아야 한다. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import type { DeckJson, SegmentJson } from '../../src/slices/deck-editing/index.server.ts';
import { useTakes } from '../../src/slices/deck-editing/takes.client.ts';
import { deck, openChanges, segment } from './changes-fixture.ts';
import { format, path } from './deck-save-fixture.ts';

const props = (title: string, sub = '부제') => ({ title, kicker: '머리', place: '광주', sub });
const plain = (id: string, title = id) => segment(id, title, { props: props(title) });
/** 버전 A를 쓰고 B를 남겨 둔 구간. 제목 말고는 두 버전의 칸이 같다 */
const pair = (more: object = {}) => segment('a', '가-A', {
	props: props('가-A'), ...more,
	takes: [{ id: 'A', name: 'A', use: true }, { id: 'B', name: 'B', scene: 'title', sceneVersion: 1, seed: 1, props: props('가-B'), beats: [], ...more }]
});
const start = (more: object = {}): DeckJson => JSON.parse(format(deck(pair(more), plain('b'), plain('c'))));

function use(before: DeckJson, take: string): DeckJson {
	const segments = useTakes(before.segments, 'a', take, { sceneOf: ({ scene }) => scene, commit: null });
	if ('refused' in segments) throw new Error(segments.refused);
	return { ...before, segments };
}
const edit = (before: DeckJson, change: (segment: SegmentJson) => SegmentJson): DeckJson =>
	({ ...before, segments: before.segments.map((row) => row.id === 'a' ? change(row) : row) });
const sub = (value: string) => (row: SegmentJson): SegmentJson => ({ ...row, props: { ...row.props, sub: value } });
const read = async (dir: string): Promise<DeckJson> => JSON.parse(await readFile(join(dir, path), 'utf8'));

it.each([
	['보이는 칸을', {}, sub('A에서 고친 부제')],
	['노트를', { notes: '말할 것' }, (row: SegmentJson): SegmentJson => ({ ...row, notes: 'A에서 고친 노트' })]
])('라이브가 B로 바꾼 동안 실험이 A의 %s 고쳤으면 합치지 않고, 따라잡기가 그 구간을 통째로 충돌로 낸다', async (_, more, change) => {
	const f = await openChanges(start(more));
	const [live, mine] = [use(start(more), 'B'), edit(start(more), change)];
	await f.commitLive({ [path]: format(live) });
	await f.edit({ [path]: format(mine) });

	const before = await readFile(join(f.root, path), 'utf8');
	expect(await f.land()).toMatchObject({ status: 409, body: { code: 'conflict' } });
	expect(await readFile(join(f.root, path), 'utf8')).toBe(before);
	// 비교 화면은 어느 구간인지까지 짚는다.
	const compared = await f.changes();
	expect(compared.blocks).toMatchObject([{ code: 'both' }]);
	expect(compared.decks[0].segments).toMatchObject([{ id: 'a', both: true }]);

	expect(await f.command('catchup')).toMatchObject({ status: 200, body: { unresolved: [{ path, kind: 'text' }] } });
	const marked = await readFile(join(f.work, path), 'utf8');
	const [, own, other] = /^<{7} HEAD\n([^]*?)^={7}\n([^]*?)^>{7} [0-9a-f]{40}\n/m.exec(marked) ?? [];
	const row = (text: string | undefined) => JSON.parse((text ?? '').trim().replace(/,$/, ''));
	expect(row(own)).toEqual(mine.segments[0]);
	expect(row(other)).toEqual(live.segments[0]);
	expect(marked.match(/^<{7}/gm)).toHaveLength(1);
}, 240_000);

it('엇갈린 구간은 통째로 충돌하고, 같은 덱의 다른 구간에서 고친 것은 그대로 합친다', async () => {
	const f = await openChanges(start());
	const title = (id: string, value: string) => (before: DeckJson): DeckJson => ({
		...before, segments: before.segments.map((row) => row.id === id ? { ...row, props: props(value) } : row)
	});
	await f.commitLive({ [path]: format(title('c', '라이브의 끝')(use(start(), 'B'))) });
	const mine = edit(start(), sub('A에서 고친 부제'));
	await f.edit({ [path]: format({ ...mine, segments: [...mine.segments, plain('d', '실험의 새 구간')] }) });
	expect(await f.command('catchup')).toMatchObject({ status: 200, body: { unresolved: [{ path, kind: 'text' }] } });
	const marked = await readFile(join(f.work, path), 'utf8');
	// 라이브의 버전을 두고, 실험이 고친 것을 그 버전의 칸에 옮겨 푼다.
	const kept = use(start(), 'B').segments[0];
	const solved = marked.replace(/^<{7} HEAD\n[^]*?^>{7} [0-9a-f]{40}\n/m, () => JSON.stringify({
		...kept, takes: kept.takes?.map((take) => take.use ? take : { ...take, props: props('가-A', 'A에서 고친 부제') })
	}) + ',\n');
	const deck: DeckJson = JSON.parse(solved);
	expect(deck.segments.map(({ props }) => props.title)).toEqual(['가-B', 'b', '라이브의 끝', '실험의 새 구간']);
	await f.put(f.work, { [path]: format(deck) });
	expect(await f.command('resolve', { path, choice: 'current', force: false })).toMatchObject({ status: 200 });
	expect(await f.command('save')).toMatchObject({ status: 200 });
	expect((await f.changes()).blocks).toEqual([]);
	expect(await f.land()).toMatchObject({ status: 200, body: { state: 'landed' } });
	const landed = await read(f.root);
	expect(landed.segments[0]).toMatchObject({ props: props('가-B'), takes: [{ id: 'A', props: { sub: 'A에서 고친 부제' } }, { id: 'B', use: true }] });
}, 240_000);

it('앞 모습을 남긴 뒤 라이브가 앞 버전으로 돌아가면, 새 모습을 이어 고친 실험을 앞 버전에 붙이지 않는다', async () => {
	const f = await openChanges(deck(plain('a', '처음'), plain('b'), plain('c')));
	await f.edit({ [path]: format(edit(await read(f.work), (row) => ({ ...row, props: { ...row.props, title: '새 모습' } }))) });
	expect(await f.land()).toMatchObject({ status: 200, body: { kept: [{ deck: 'book', segments: ['a'] }] } });
	const live = await read(f.root);
	const former = live.segments[0].takes?.find((take) => !take.use)?.id ?? '';
	await f.commitLive({ [path]: format(use(live, former)) });
	await f.edit({ [path]: format(edit(await read(f.work), sub('새 모습에서 고친 부제'))) });
	expect(await f.land()).toMatchObject({ status: 409, body: { code: 'conflict' } });
	expect((await read(f.root)).segments[0].props).toEqual(props('처음'));
}, 240_000);

it('버전만 바꾼 구간과, 앞 모습을 남긴 채 이어 고친 구간은 막지 않는다', async () => {
	const f = await openChanges(start());
	// 라이브는 버전만 바꾸고 실험은 다른 구간을 고친다.
	await f.commitLive({ [path]: format(use(start(), 'B')) });
	const mine = start();
	await f.edit({ [path]: format({ ...mine, segments: mine.segments.map((row) => row.id === 'c' ? { ...row, props: props('고친 끝') } : row) }) });
	expect(await f.land()).toMatchObject({ status: 200, body: { state: 'landed', kept: [{ deck: 'book', segments: ['c'] }] } });
	const landed = await read(f.root);
	expect(landed.segments[0]).toEqual(use(start(), 'B').segments[0]);
	// 라이브가 그 새 모습을 그대로 쓰는 동안 실험이 이어 고치면, 고친 것이 새 모습에 들어간다.
	const again = await read(f.work);
	await f.edit({ [path]: format({ ...again, segments: again.segments.map((row) => row.id === 'c' ? { ...row, props: props('고친 끝', '더 고친 부제') } : row) }) });
	expect(await f.land()).toMatchObject({ status: 200, body: { state: 'landed' } });
	expect((await read(f.root)).segments[2]).toMatchObject({ props: props('고친 끝', '더 고친 부제'), takes: [{ props: props('c') }, { props: props('고친 끝') }, { use: true }] });
}, 240_000);
