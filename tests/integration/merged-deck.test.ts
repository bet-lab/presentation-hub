/**
 * Git은 줄의 자리만 맞춘다. 고친 것이 충돌 없이 다른 버전이나 다른 구간에 붙으면 반영은 거절하고, 따라잡기는 그 구간만 다시 합치거나
 * 통째로 고르게 해야 한다.
 */
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { HUB_COMMAND_VERSION, HUB_COMMAND_VERSION_HEADER, HUB_LAND_PATH } from '../../src/slices/content-landing/index.server.ts';
import { mergeCommits } from '../../src/slices/content-landing/land-merge.server.ts';
import type { DeckJson, SegmentJson } from '../../src/slices/deck-editing/index.server.ts';
import { keepTake, removeTakes, useTakes } from '../../src/slices/deck-editing/takes.client.ts';
import { tempDir } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { deck, name, openChanges, segment } from './changes-fixture.ts';
import { format, path } from './deck-save-fixture.ts';

const props = (title: string, sub = '부제') => ({ title, kicker: '머리', place: '광주', sub });
const plain = (id: string, title = id) => segment(id, title, { props: props(title) });
/** 버전 A를 쓰고 B를 남겨 둔 구간. 제목 말고는 두 버전의 칸이 같다 */
const pair = (more: object = {}) => segment('a', '가-A', {
	props: props('가-A'), ...more,
	takes: [{ id: 'A', name: 'A', use: true }, { id: 'B', name: 'B', scene: 'title', sceneVersion: 1, seed: 1, props: props('가-B'), beats: [], ...more }]
});
const start = (more: object = {}): DeckJson => JSON.parse(format(deck(pair(more), plain('b'), plain('c'))));

type Change = (segment: SegmentJson) => SegmentJson;
function use(before: DeckJson, take: string): DeckJson {
	const segments = useTakes(before.segments, 'a', take, { sceneOf: ({ scene }) => scene, commit: null });
	if ('refused' in segments) throw new Error(segments.refused);
	return { ...before, segments };
}
const edit = (before: DeckJson, change: Change, id = 'a'): DeckJson =>
	({ ...before, segments: before.segments.map((row) => row.id === id ? change(row) : row) });
const sub = (value: string): Change => (row) => ({ ...row, props: { ...row.props, sub: value } });
/** 쓰지 않는 버전들을 지운다 */
function drop(row: SegmentJson, ids: string[]): SegmentJson {
	const next = removeTakes([row], ids.map((take) => ({ segment: row.id, take })), [], { sceneOf: ({ scene }) => scene, commit: null });
	if ('refused' in next) throw new Error(next.refused);
	return next[0];
}
/** 쓰지 않는 버전의 부제를 고친다 */
const resting = (value: string): Change => (row) =>
	({ ...row, takes: row.takes?.map((take) => take.use ? take : { ...take, props: { ...take.props, sub: value } }) });
const title = (value: string): Change => (row) => ({ ...row, props: { ...row.props, title: value } });
const only = (id: string): Change => (row) =>
	drop(row, (row.takes ?? []).filter((take) => take.id !== id).map((take) => take.id));
/** 첫 구간을 옮긴다 */
const moved = ({ segments: [first, ...rest], ...before }: DeckJson, to: number): DeckJson => ({ ...before, segments: rest.toSpliced(to, 0, first) });
const read = async (dir: string, file = path): Promise<DeckJson> => JSON.parse(await readFile(join(dir, file), 'utf8'));

/** 표시 하나 안에 든 양쪽의 글이다 */
function sidesOf(marked: string): [string, string] {
	expect(marked.match(/^<{7}/gm)).toHaveLength(1);
	const [, own, other] = /^<{7} HEAD\n([^]*?)^={7}\n([^]*?)^>{7} [0-9a-f]{40}$/m.exec(marked) ?? [];
	return [own ?? '', other ?? ''];
}
const rowOf = (text: string): SegmentJson => JSON.parse(text.trim().replace(/,$/, ''));

describe('Git이 충돌 없이 합친 덱', () => {
	type Files = Record<string, string>;
	const file = (value: DeckJson, at = path): Files => ({ [at]: format(value) });

	/** 갈라진 두 커밋을 만든다. crossed는 갈라진 두 기기가 한 번 엇갈려 합친 이력으로, 엇갈리기 전의 두 쪽과 그 둘을 합친 파일이 차례로 든다. */
	async function fork(base: Files, ours: Files, theirs: Files, crossed?: [Files, Files, Files]) {
		const { dir: root, cleanup } = await tempDir('hub-merged-');
		onTestFinished(cleanup);
		const git = gitIn(root);
		const commit = async (files: Files, ...parents: string[]) => {
			await rm(join(root, 'decks'), { recursive: true, force: true });
			for (const [name, text] of Object.entries(files)) {
				await mkdir(dirname(join(root, name)), { recursive: true });
				await writeFile(join(root, name), text);
			}
			await git('add', '-A');
			const tree = (await git('write-tree')).trim();
			return (await git('commit-tree', tree, ...parents.flatMap((id) => ['-p', id]), '-m', '저장')).trim();
		};
		await git('init', '-q', '-b', 'main');
		const from = await commit(base);
		const parents = [from, from];
		if (crossed) {
			const [live, mine] = [await commit(crossed[0], from), await commit(crossed[1], from)];
			parents.splice(0, 2, await commit(crossed[2], live, mine), await commit(crossed[2], mine, live));
		}
		const commits = { ours: await commit(ours, parents[0]), theirs: await commit(theirs, parents[1]) };
		expect((await git('merge-base', '--all', commits.ours, commits.theirs)).trim().split('\n')).toHaveLength(crossed ? 2 : 1);
		return { git, run: (decks?: 'strict' | 'checked' | 'lines') => mergeCommits({ root, ...commits, decks }) };
	}

	/** 덱을 보지 않는 병합과 보는 병합을 견준다. Git이 스스로 충돌을 냈으면 이 시험이 보려는 덱이 아니다. */
	async function merge(...sides: Parameters<typeof fork>) {
		const { git, run } = await fork(...sides);
		const plain = await run('lines');
		expect(plain).toMatchObject({ problem: null });
		return {
			run, plain, made: async (at = path): Promise<DeckJson> => JSON.parse(await git('show', plain.commit + ':' + at)),
			files: async () => (await git('ls-tree', '-r', '--name-only', String(plain.commit))).trim().split('\n')
		};
	}

	const three = deck(plain('a'), plain('b'), plain('c'));
	it.each<[string, DeckJson, DeckJson, DeckJson, string[]]>([
		['라이브가 B로 바꾼 동안 쓰던 A를 고침', start(), use(start(), 'B'), edit(start(), sub('고침')), ['a']],
		['라이브가 B로 바꾼 동안 쉬는 B를 고침', start(), use(start(), 'B'), edit(start(), resting('고침')), ['a']],
		['라이브가 옆 구간과 자리를 바꾼 동안 그 구간을 고침', three, moved(three, 1), edit(three, sub('고침')), ['a', 'b']]
	])('%s: 고친 것이 다른 자리에 붙은 덱과 구간을 짚어 거절한다', async (_, base, live, mine, segments) => {
		const { run, plain, made } = await merge(file(base), file(live), file(mine));
		const strays = [{ path, segments, unread: false }];
		// 줄대로 합친 결과를 받는 비교 화면도 같은 덱을 받는다.
		expect(plain).toMatchObject({ strays });
		for (const decks of ['strict', 'checked'] as const) expect(await run(decks)).toMatchObject({ commit: null, problem: 'merge', paths: [path], strays });
		// 거절할 까닭이 실제로 있다. 줄로 합친 덱의 그 구간은 어느 쪽의 것도 아니다.
		const rows = (value: DeckJson) => value.segments.find(({ id }) => id === segments.at(-1));
		for (const side of [live, mine]) expect(rows(await made())).not.toEqual(rows(side));
	});

	it.each<[string, DeckJson, DeckJson]>([
		['서로 다른 버전 하나씩만 남김', edit(use(start(), 'B'), only('B')), edit(edit(start(), only('A')), sub('고침'))],
		['다른 구간의 제목을 서로 다르게 고침', edit(use(start(), 'B'), title('라이브의 끝'), 'c'), edit(edit(start(), sub('고침')), title('실험의 끝'), 'c')]
	])('%s: Git이 충돌로 낸 덱에서도, 충돌 표시 없이 어긋난 구간을 함께 짚는다', async (_, live, mine) => {
		const { run } = await fork(file(start()), file(live), file(mine));
		for (const decks of ['strict', 'checked'] as const) {
			expect(await run(decks)).toMatchObject({ commit: null, problem: 'merge', paths: [path], strays: [{ path, segments: ['a'], unread: false }] });
		}
	});

	it.each<[string, DeckJson, DeckJson, DeckJson, DeckJson]>([
		['앞 모습을 남기기만 한 동안 쓰는 모습을 고침', start(),
			edit(start(), (row) => keepTake(row, 'kept', '2026-12-26', null) ?? row), edit(start(), sub('고침')),
			edit(edit(start(), (row) => keepTake(row, 'kept', '2026-12-26', null) ?? row), sub('고침'))],
		['버전이 없던 구간의 앞 모습을 남기고 바꾼 동안 같은 구간의 다른 칸을 고침', three,
			edit(three, (row) => ({ ...(keepTake(row, 'kept', '2026-12-26', null) ?? row), props: props('새 제목') })), edit(three, sub('고침')),
			edit(three, (row) => ({ ...(keepTake(row, 'kept', '2026-12-26', null) ?? row), props: props('새 제목', '고침') }))],
		['버전만 바꾼 동안 다른 구간을 고침', start(), use(start(), 'B'), edit(start(), sub('고침'), 'c'), edit(use(start(), 'B'), sub('고침'), 'c')]
	])('%s: 제자리에 들어갔으므로 그대로 합친다', async (_, base, live, mine, want) => {
		const { run, made } = await merge(file(base), file(live), file(mine));
		expect(await run()).toMatchObject({ problem: null, commit: expect.any(String) });
		expect(await made()).toEqual(JSON.parse(format(want)));
	});

	it('두 기기가 엇갈려 합친 이력에서는, 엇갈리기 전에 고친 것을 나중에 고친 것으로 치지 않는다', async () => {
		const [early, late] = [edit(start(), sub('라이브 1'), 'b'), edit(start(), sub('실험 1'), 'c')];
		const both = edit(early, sub('실험 1'), 'c');
		const [live, mine] = [edit(both, sub('라이브 2'), 'b'), edit(both, sub('실험 2'), 'c')];
		const crossed: [Files, Files, Files] = [file(early), file(late), file(both)];
		const fine = await merge(file(start()), file(live), file(mine), crossed);
		expect(await fine.run()).toMatchObject({ problem: null });
		expect((await fine.made()).segments.map(({ props }) => props.sub)).toEqual(['부제', '라이브 2', '실험 2']);
		// 그 뒤에 라이브가 버전을 바꾼 구간만 짚는다.
		const { run } = await merge(file(start()), file(use(live, 'B')), file(edit(mine, sub('고침'))), crossed);
		expect(await run()).toMatchObject({ problem: 'merge', strays: [{ path, segments: ['a'], unread: false }] });
	});

	describe('한쪽이 덱 폴더의 이름을 바꿨으면', () => {
		const renamed = 'decks/novel/deck.json';
		const novel = (value: DeckJson): Files => file({ ...value, id: 'novel' }, renamed);
		const note = 'decks/book/requests/later.json';

		it.each<[string, (value: DeckJson) => Files, (value: DeckJson) => Files]>([['라이브', novel, file], ['실험', file, novel]])(
			'%s 쪽에서 바꾼 이름에 다른 쪽의 수정과 새 파일이 들어간다', async (_, live, mine) => {
				const other = (files: Files): Files => path in files ? { ...files, [note]: '{}' } : files;
				const { run, plain, made, files } = await merge(
					{ ...file(three), 'decks/book/record.md': '기록' },
					{ ...other(live(edit(three, sub('라이브'), 'a'))), ...(live === novel ? { 'decks/novel/record.md': '기록' } : { 'decks/book/record.md': '기록' }) },
					{ ...other(mine(edit(three, sub('실험'), 'c'))), ...(mine === novel ? { 'decks/novel/record.md': '기록' } : { 'decks/book/record.md': '기록' }) }
				);
				expect(plain).not.toHaveProperty('strays');
				expect(await run()).toMatchObject({ problem: null });
				expect(await made(renamed)).toEqual(JSON.parse(format({ ...edit(edit(three, sub('라이브'), 'a'), sub('실험'), 'c'), id: 'novel' })));
				expect(await files()).toEqual(['decks/novel/deck.json', 'decks/novel/record.md', 'decks/novel/requests/later.json']);
			}
		);

		it('고친 것이 다른 버전에 붙은 구간을 새 이름의 덱에서 짚는다', async () => {
			const { run } = await merge(file(start()), novel(use(start(), 'B')), file(edit(start(), sub('고침'))));
			expect(await run()).toMatchObject({ commit: null, problem: 'merge', paths: [renamed], strays: [{ path: renamed, segments: ['a'], unread: false }] });
		});

		it('두 쪽이 저마다 다른 이름을 붙인 덱은 합치지 않는다', async () => {
			const { run } = await fork(file(three), novel(three), file({ ...three, id: 'essay' }, 'decks/essay/deck.json'));
			expect(await run()).toMatchObject({ commit: null, problem: 'merge' });
		});
	});

	it('읽을 수 없는 덱은, 합친 덱을 뒤에서 검사하는 반영에만 맡긴다', async () => {
		const broken = format(edit(start(), sub('고침'))).replace(/\n {2}\]\n\}\n$/, ',\n  ]\n}\n');
		const { run } = await merge(file(start()), file(use(start(), 'B')), { [path]: broken });
		expect(await run()).toMatchObject({ commit: null, problem: 'merge', paths: [path], strays: [{ path, segments: [], unread: true }] });
		expect(await run('checked')).toMatchObject({ problem: null });
	});
});

it.each([
	['쓰던 A의 보이는 칸을', {}, sub('A에서 고친 부제')],
	['쓰던 A의 노트를', { notes: '말할 것' }, (row: SegmentJson): SegmentJson => ({ ...row, notes: 'A에서 고친 노트' })],
	['쉬는 B를', {}, resting('B에서 고친 부제')]
])('라이브가 B로 바꾼 동안 실험이 %s 고쳤으면 합치지 않고, 따라잡기가 그 구간을 통째로 충돌로 낸다', async (_, more, change) => {
	const f = await openChanges(start(more));
	const [live, mine] = [use(start(more), 'B'), edit(start(more), change)];
	await f.commitLive({ [path]: format(live) });
	await f.edit({ [path]: format(mine) });

	const before = await readFile(join(f.root, path), 'utf8');
	expect(await f.land()).toMatchObject({ status: 409, body: { code: 'conflict', message: [
		'실험에서 hub catchup으로 충돌을 푼 뒤 다시 반영하세요.',
		path + ' · 구간 a · 줄로 합치면 고친 것이 다른 버전이나 다른 구간에 들어갑니다.'
	].join('\n') } });
	expect(await readFile(join(f.root, path), 'utf8')).toBe(before);
	// 비교 화면도 같은 구간을 막는다.
	const compared = await f.changes();
	expect(compared.blocks).toMatchObject([{ code: 'both' }]);
	expect(compared.decks[0].segments).toMatchObject([{ id: 'a', both: true }]);

	expect(await f.command('catchup')).toMatchObject({ status: 200, body: { unresolved: [{ path, kind: 'text' }] } });
	const [own, other] = sidesOf(await readFile(join(f.work, path), 'utf8'));
	expect(rowOf(own)).toEqual(mine.segments[0]);
	expect(rowOf(other)).toEqual(live.segments[0]);
}, 240_000);

it('충돌한 구간을 풀면, 같은 덱의 다른 구간에서 고친 것까지 함께 반영된다', async () => {
	const f = await openChanges(start());
	await f.commitLive({ [path]: format(edit(use(start(), 'B'), title('라이브의 끝'), 'c')) });
	const mine = edit(start(), sub('A에서 고친 부제'));
	await f.edit({ [path]: format({ ...mine, segments: [...mine.segments, plain('d', '실험의 새 구간')] }) });
	expect(await f.command('catchup')).toMatchObject({ status: 200, body: { unresolved: [{ path, kind: 'text' }] } });
	const marked = await readFile(join(f.work, path), 'utf8');
	// 라이브의 버전을 두고, 실험이 고친 것을 그 버전의 칸에 옮겨 푼다.
	const solved = marked.replace(/^<{7} HEAD\n[^]*?^>{7} [0-9a-f]{40}\n/m, () =>
		JSON.stringify(resting('A에서 고친 부제')(use(start(), 'B').segments[0])) + ',\n');
	const merged: DeckJson = JSON.parse(solved);
	expect(merged.segments.map(({ props }) => props.title)).toEqual(['가-B', 'b', '라이브의 끝', '실험의 새 구간']);
	await f.put(f.work, { [path]: format(merged) });
	expect(await f.command('resolve', { path, choice: 'current', force: false })).toMatchObject({ status: 200 });
	expect(await f.command('save')).toMatchObject({ status: 200 });
	expect((await f.changes()).blocks).toEqual([]);
	expect(await f.land()).toMatchObject({ status: 200, body: { state: 'landed' } });
	const landed = await read(f.root);
	expect(landed.segments[0]).toMatchObject({ props: props('가-B'), takes: [{ id: 'A', props: { sub: 'A에서 고친 부제' } }, { id: 'B', use: true }] });
}, 240_000);

it('반영이 앞 모습을 남겨도 실험이 이어 고치는 버전의 id는 그대로라, 다른 버전으로 바꾼 라이브에도 제 버전을 찾아 옮길 수 있다', async () => {
	const f = await openChanges(deck(plain('a', '처음'), plain('b'), plain('c')));
	await f.edit({ [path]: format(edit(await read(f.work), title('새 모습'))) });
	expect(await f.land()).toMatchObject({ status: 200, body: { kept: [{ deck: 'book', segments: ['a'] }] } });
	const live = await read(f.root);
	const [former, now] = live.segments[0].takes ?? [];
	expect(now).toMatchObject({ id: 'a', use: true });
	await f.commitLive({ [path]: format(use(live, former.id)) });
	await f.edit({ [path]: format(edit(await read(f.work), sub('새 모습에서 고친 부제'))) });
	expect(await f.land()).toMatchObject({ status: 409, body: { code: 'conflict' } });
	expect((await read(f.root)).segments[0].props).toEqual(props('처음'));

	// 실험의 구간에는 버전 목록이 없다. 그 모습은 구간과 id가 같은 버전의 것이다.
	expect(await f.command('catchup')).toMatchObject({ status: 200, body: { unresolved: [{ path, kind: 'text' }] } });
	const [mine, other] = sidesOf(await readFile(join(f.work, path), 'utf8')).map(rowOf);
	const solved = { ...other, takes: other.takes?.map((take) => take.id === mine.id ? { ...take, props: mine.props } : take) };
	await f.put(f.work, { [path]: format({ ...live, segments: [solved, ...live.segments.slice(1)] }) });
	expect(await f.command('resolve', { path, choice: 'current', force: false })).toMatchObject({ status: 200 });
	expect(await f.command('save')).toMatchObject({ status: 200 });
	expect(await f.land()).toMatchObject({ status: 200, body: { state: 'landed' } });
	expect((await read(f.root)).segments[0]).toMatchObject({
		props: props('처음'), takes: [{ id: former.id, use: true }, { id: 'a', props: props('새 모습', '새 모습에서 고친 부제') }]
	});
}, 240_000);

it('라이브가 앞 모습으로 돌아가 새 모습을 지운 뒤 다시 버전을 만들었어도, 새 모습을 이어 고친 것을 그 버전에 붙이지 않는다', async () => {
	const f = await openChanges(deck(plain('a', '처음'), plain('b'), plain('c')));
	await f.edit({ [path]: format(edit(await read(f.work), title('새 모습'))) });
	expect(await f.land()).toMatchObject({ status: 200, body: { kept: [{ deck: 'book', segments: ['a'] }] } });
	const landed = await read(f.root);
	const former = landed.segments[0].takes?.[0].id ?? '';
	// 하나만 남은 버전의 id는 구간에 남는다. 다시 버전을 만들어도 지운 버전의 id를 물려받지 않는다.
	const alone = edit(use(landed, former), (row) => drop(row, ['a']));
	expect(alone.segments[0]).toMatchObject({ id: 'a', take: former, props: props('처음') });
	await f.commitLive({ [path]: format(alone) });
	const live = edit(alone, (row) => title('셋째 모습')(keepTake(row, 'again', '2026-12-26', null) ?? row));
	await f.commitLive({ [path]: format(live) });
	await f.edit({ [path]: format(edit(await read(f.work), sub('새 모습에서 고친 부제'))) });
	expect(await f.land()).toMatchObject({ status: 409, body: { code: 'conflict', message: expect.stringContaining(path + ' · 구간 a · ') } });
	expect((await read(f.root)).segments[0]).toEqual(live.segments[0]);
}, 240_000);

it('라이브가 새 모습을 그대로 쓰는 동안 이어 고친 것은 막지 않고 새 모습에 넣는다', async () => {
	const f = await openChanges(start());
	await f.commitLive({ [path]: format(use(start(), 'B')) });
	const look = (...texts: [string, string?]): Change => (row) => ({ ...row, props: props(...texts) });
	await f.edit({ [path]: format(edit(start(), look('고친 끝'), 'c')) });
	expect(await f.land()).toMatchObject({ status: 200, body: { state: 'landed', kept: [{ deck: 'book', segments: ['c'] }] } });
	expect((await read(f.root)).segments[0]).toEqual(use(start(), 'B').segments[0]);
	await f.edit({ [path]: format(edit(await read(f.work), look('고친 끝', '더 고친 부제'), 'c')) });
	expect(await f.land()).toMatchObject({ status: 200, body: { state: 'landed' } });
	expect((await read(f.root)).segments[2]).toMatchObject({
		props: props('고친 끝', '더 고친 부제'), takes: [{ props: props('c') }, { props: props('고친 끝') }, { id: 'c', use: true }]
	});
}, 240_000);

it('따라잡기는 어긋난 덱만 다시 합친다. 옮겨진 구간도 한쪽만 고쳤으면 저절로, 둘 다 고쳤으면 구간째 한 번 고르게 한다', async () => {
	const at = (id: string) => 'decks/' + id + '/deck.json';
	const file = (id: string, value: DeckJson) => ({ [at(id)]: format({ ...value, id }) });
	const [first, bare] = [[pair(), plain('b'), plain('c'), plain('d')], ['a', 'b', 'c', 'd'].map((id) => plain(id))].map((rows): DeckJson =>
		JSON.parse(format(deck(...rows))));
	const ids = ['apart', 'broken', 'moved', 'old'];
	const f = await openChanges(start(), Object.assign(file('swapped', bare), ...ids.map((id) => file(id, first))));
	const live = use(first, 'B');
	const mine = edit(first, sub('A에서 고친 부제'));
	await f.git('mv', 'decks/old', 'decks/new');
	await f.commitLive({
		...file('swapped', moved(bare, 1)), ...file('moved', moved(live, 3)), ...file('apart', moved(live, 3)), ...file('broken', live), ...file('new', live)
	});
	const broken = file('broken', mine)[at('broken')].replace(/\n {2}\]\n\}\n$/, ',\n  ]\n}\n');
	await f.edit({
		...file('swapped', edit(bare, sub('고친 부제'))), ...file('moved', mine), ...file('apart', moved(mine, 1)), [at('broken')]: broken, ...file('old', mine)
	});

	expect(await f.command('catchup')).toMatchObject({ status: 200, body: { unresolved: [
		{ path: at('apart'), kind: 'text' }, { path: at('broken'), kind: 'text' }, { path: at('moved'), kind: 'text' }, { path: at('new'), kind: 'rename' }
	] } });
	expect((await read(f.work, at('swapped'))).segments).toEqual(moved(edit(bare, sub('고친 부제')), 1).segments);

	const text = await readFile(join(f.work, at('moved')), 'utf8');
	const [own, other] = sidesOf(text).map(rowOf);
	expect([own, other]).toEqual([mine.segments[0], live.segments[0]]);
	// 라이브가 옮긴 자리를 따르고, 충돌한 구간은 그 자리에 한 번만 있다.
	expect([...text.matchAll(/^ {6}"id": "([^"]+)"/gm)].map(([, id]) => id)).toEqual(['b', 'c', 'd', 'a', 'a']);

	// 두 쪽이 서로 다른 자리로 옮겼거나 읽을 수 없는 덱은 구간으로 나눌 수 없어 파일째 고른다.
	const whole = sidesOf(await readFile(join(f.work, at('apart')), 'utf8'));
	expect(whole).toEqual([file('apart', moved(mine, 1)), file('apart', moved(live, 3))].map((files) => files[at('apart')]));
	expect(sidesOf(await readFile(join(f.work, at('broken')), 'utf8'))).toEqual([broken, file('broken', live)[at('broken')]]);
}, 240_000);

describe('한쪽이 이름을 바꾼 덱에서 같은 구간을 둘 다 고쳤으면', () => {
	const next = 'decks/novel/deck.json';
	const three = (): DeckJson => JSON.parse(format(deck(plain('a'), plain('b'), plain('c'))));
	const both = (value: string, id: string) => edit(edit(three(), title(value), 'b'), sub(value), id);

	async function open(by: 'live' | 'mine') {
		const f = await openChanges(three(), { 'decks/book/record.md': '기록' });
		const named = { [next]: format({ ...both(by === 'live' ? '라이브' : '실험', by === 'live' ? 'a' : 'c'), id: 'novel' }) };
		if (by === 'live') {
			await f.git('mv', 'decks/book', 'decks/novel');
			await f.commitLive(named);
			await f.edit({ [path]: format(both('실험', 'c')), 'decks/book/requests/later.json': '{}' });
		} else {
			await rename(join(f.work, 'decks/book'), join(f.work, 'decks/novel'));
			await f.edit(named);
			await f.commitLive({ [path]: format(both('라이브', 'a')), 'decks/book/requests/later.json': '{}' });
		}
		expect(await f.command('catchup')).toMatchObject({ status: 200, body: { unresolved: [{ path: next, kind: 'rename' }] } });
		return f;
	}
	const files = async (f: Awaited<ReturnType<typeof open>>) => (await f.trial('ls-tree', '-r', '--name-only', 'HEAD', '--', 'decks')).trim().split('\n');
	const whole = ['decks/article/deck.json', ...['deck.json', 'notes/appendix.dat', 'record.md', 'requests/later.json'].map((name) => 'decks/novel/' + name)];

	it.each(['live', 'mine'] as const)('%s 쪽의 새 이름에서 그 구간만 고르게 하고, 저마다 고친 구간은 저절로 합친다', async (by) => {
		const f = await open(by);
		const text = await readFile(join(f.work, next), 'utf8');
		const [own, other] = sidesOf(text);
		expect([own, other].map((side) => side.includes('"title": "실험"') || side.includes('"title": "라이브"'))).toEqual([true, true]);
		const solved = text.replace(/^<{7} HEAD\n([^]*?)^={7}\n[^]*?^>{7} [0-9a-f]{40}\n/m, '$1');
		const wanted = { ...edit(edit(edit(three(), title('실험'), 'b'), sub('라이브'), 'a'), sub('실험'), 'c'), id: 'novel' };
		expect(JSON.parse(solved)).toEqual(JSON.parse(format(wanted)));
		await f.put(f.work, { [next]: solved });
		expect(await f.command('resolve', { path: next, choice: 'current', force: false })).toMatchObject({ status: 200 });
		expect(await f.command('save')).toMatchObject({ status: 200 });
		expect(await files(f)).toEqual(whole);
	}, 240_000);

	it.each([['live', 'ours', '실험', 'c'], ['live', 'theirs', '라이브', 'a'], ['mine', 'ours', '실험', 'c'], ['mine', 'theirs', '라이브', 'a']] as const)(
		'%s 쪽이 바꿨을 때 %s를 통째로 골라도 새 이름에 두어 요청과 기록이 덱과 갈라지지 않는다', async (by, choice, value, id) => {
			const f = await open(by);
			expect(await f.command('resolve', { path: next, choice, force: false })).toMatchObject({ status: 200, body: { unresolved: [] } });
			expect(await f.command('save')).toMatchObject({ status: 200 });
			expect(await read(f.work, next)).toEqual(JSON.parse(format({ ...both(value, id), id: 'novel' })));
			expect(await files(f)).toEqual(whole);
		}, 240_000
	);

	// 짧은 기록은 두 쪽이 고치면 Git이 이름만 바꾼 파일로 보지 않는다.
	it.each(['live', 'mine'] as const)('%s 쪽이 바꾼 덱의 기록도 둘 다 고쳤으면, 무엇을 골라도 새 폴더에 있다', async (by) => {
		const record = (value: string, more = '') => ['첫 줄', value, ...Array.from({ length: 30 }, (_, i) => '기록 ' + i)].join('\n') + more;
		const names = ['record.md', 'notes/short.md'];
		const at = (id: string, files: string[]) => Object.fromEntries(names.map((name, i) => ['decks/' + id + '/' + name, files[i]]));
		const f = await openChanges(three(), at('book', [record('처음'), '처음']));
		const [mine, live] = [[record('실험'), '실험에서 새로 적음'], [record('라이브'), '라이브가 모두 바꿈']];
		const named = { [next]: format({ ...three(), id: 'novel' }) };
		if (by === 'live') {
			await f.git('mv', 'decks/book', 'decks/novel');
			await f.commitLive({ ...named, ...at('novel', live) });
			await f.edit(at('book', mine));
		} else {
			await rename(join(f.work, 'decks/book'), join(f.work, 'decks/novel'));
			await f.edit({ ...named, ...at('novel', mine) });
			await f.commitLive(at('book', live));
		}
		const paths = names.map((name) => 'decks/novel/' + name).sort();
		expect(await f.command('catchup')).toMatchObject({ status: 200, body: { unresolved: paths.map((path) => ({ path, kind: 'rename' })) } });
		expect(await readFile(join(f.work, 'decks/novel/notes/short.md'), 'utf8')).toBe(mine[1]);
		expect(await f.command('resolve', { path: 'decks/novel/record.md', choice: 'theirs', force: false })).toMatchObject({ status: 200 });
		expect(await f.command('resolve', { path: 'decks/novel/notes/short.md', choice: 'ours', force: false })).toMatchObject({ status: 200, body: { unresolved: [] } });
		expect(await f.command('save')).toMatchObject({ status: 200 });
		expect((await files(f)).filter((path) => path !== 'decks/article/deck.json')).toEqual([next, 'decks/novel/notes/appendix.dat', ...paths]);
		expect(await Promise.all(paths.map((path) => readFile(join(f.work, path), 'utf8')))).toEqual([mine[1], live[0]]);
	}, 240_000);

	it.each([['live', 'ours'], ['live', 'theirs'], ['mine', 'ours'], ['mine', 'theirs']] as const)(
		'%s 쪽이 바꾼 덱에 두 쪽이 저마다 기록을 새로 적었으면, 둘 다 보이고 %s를 골라도 그 글이 남는다', async (by, choice) => {
			const f = await openChanges(three());
			const named = { [next]: format({ ...three(), id: 'novel' }) };
			if (by === 'live') {
				await f.git('mv', 'decks/book', 'decks/novel');
				await f.commitLive({ ...named, 'decks/novel/record.md': '라이브의 기록\n' });
				await f.edit({ 'decks/book/record.md': '실험의 기록\n' });
			} else {
				await rename(join(f.work, 'decks/book'), join(f.work, 'decks/novel'));
				await f.edit({ ...named, 'decks/novel/record.md': '실험의 기록\n' });
				await f.commitLive({ 'decks/book/record.md': '라이브의 기록\n' });
			}
			const record = 'decks/novel/record.md';
			expect(await f.command('catchup')).toMatchObject({ status: 200, body: { unresolved: [{ path: record, kind: 'rename' }] } });
			expect(await readFile(join(f.work, record), 'utf8')).toMatch(/^<{7} HEAD.*\n실험의 기록\n={7}\n라이브의 기록\n>{7} [0-9a-f]{40}.*\n$/);
			expect(await f.command('resolve', { path: record, choice, force: false })).toMatchObject({ status: 200, body: { unresolved: [] } });
			expect(await f.command('save')).toMatchObject({ status: 200 });
			expect(await readFile(join(f.work, record), 'utf8')).toBe(choice === 'ours' ? '실험의 기록\n' : '라이브의 기록\n');
			expect((await files(f)).filter((path) => path.startsWith('decks/book/'))).toEqual([]);
		}, 240_000
	);
});

it('두 쪽이 덱을 다른 들여쓰기로 적었어도 따라잡기는 구간마다 합치고, 둘 다 고친 줄만 고르게 한다', async () => {
	const at = (id: string) => 'decks/' + id + '/deck.json';
	const three = (id: string): DeckJson => JSON.parse(format({ ...deck(plain('a'), plain('b'), plain('c')), id }));
	// 에이전트가 직접 쓴 덱은 탭으로 들여 쓰고, 화면에서 저장한 덱은 두 칸으로 들여 쓴다. 그래서 줄로는 파일 전체가 다르다.
	const tabs = (value: DeckJson) => JSON.stringify(value, null, '\t') + '\n';
	const f = await openChanges(start(), { [at('near')]: tabs(three('near')), [at('same')]: tabs(three('same')) });
	const live = (id: string) => edit(three(id), sub('라이브의 부제'), 'b');
	const mine = (id: string) => edit(three(id), sub('실험의 부제'), 'c');
	await f.commitLive({ [at('near')]: format(live('near')), [at('same')]: format(edit(live('same'), title('라이브의 제목'))) });
	await f.edit({ [at('near')]: tabs(mine('near')), [at('same')]: tabs(edit(mine('same'), title('실험의 제목'))) });

	expect(await f.command('catchup')).toMatchObject({ status: 200, body: { unresolved: [{ path: at('same'), kind: 'text' }] } });
	expect(await readFile(join(f.work, at('near')), 'utf8')).toBe(format(edit(live('near'), sub('실험의 부제'), 'c')));
	const text = await readFile(join(f.work, at('same')), 'utf8');
	expect(sidesOf(text).map((side) => side.trim())).toEqual(['"title": "실험의 제목",', '"title": "라이브의 제목",']);
	const solved = text.replace(/^<{7} HEAD\n([^]*?)^={7}\n[^]*?^>{7} [0-9a-f]{40}\n/m, '$1');
	expect(solved).toBe(format(edit(edit(live('same'), sub('실험의 부제'), 'c'), title('실험의 제목'))));
}, 240_000);

it('두 기기가 엇갈려 합친 이력에서도 어긋난 구간만 고르게 하고, 한쪽만 이어 고친 구간은 저절로 합친다', async () => {
	const f = await openChanges(start());
	await f.edit({ [path]: format(edit(start(), sub('실험 1'), 'c')) });
	const first = await f.tip();
	await f.commitLive({ [path]: format(edit(start(), sub('라이브 1'), 'b')) });
	const early = await f.tip(f.git);
	await f.git('merge', '-q', '--no-ff', '-m', '다른 기기의 합치기', first);
	await f.trial('merge', '-q', '--no-ff', '-m', '다른 기기의 따라잡기', early);
	const both = await read(f.root);
	const [live, mine] = [edit(use(both, 'B'), sub('라이브 2'), 'b'), edit(edit(both, sub('A에서 고친 부제')), sub('실험 2'), 'c')];
	await f.commitLive({ [path]: format(live) });
	await f.edit({ [path]: format(mine) });
	expect((await f.git('merge-base', '--all', 'main', name)).trim().split('\n')).toHaveLength(2);

	expect(await f.land()).toMatchObject({ status: 409, body: { message: expect.stringContaining(path + ' · 구간 a · ') } });
	expect(await f.command('catchup')).toMatchObject({ status: 200, body: { unresolved: [{ path, kind: 'text' }] } });
	const text = await readFile(join(f.work, path), 'utf8');
	expect(sidesOf(text).map(rowOf)).toEqual([mine.segments[0], live.segments[0]]);
	const solved: DeckJson = JSON.parse(text.replace(/^<{7} HEAD\n[^]*?^={7}\n([^]*?)^>{7} [0-9a-f]{40}\n/m, '$1'));
	expect(solved.segments).toEqual([live.segments[0], live.segments[1], mine.segments[2]]);
}, 240_000);

it('다시 합쳐 충돌이 모두 풀린 따라잡기는 한 번에 끝나고, 그대로 반영된다', async () => {
	const three = deck(plain('a'), plain('b'), plain('c'));
	const f = await openChanges(three);
	await f.commitLive({ [path]: format(moved(edit(three, sub('라이브가 고친 옆 구간'), 'b'), 1)) });
	await f.edit({ [path]: format(edit(three, sub('고친 부제'))) });
	expect(await f.land()).toMatchObject({ status: 409, body: { code: 'conflict' } });
	expect(await f.command('catchup')).toMatchObject({ status: 200, body: { state: 'updated', active: false, unresolved: [] } });
	expect(await f.trial('status', '--porcelain')).toBe('');
	expect((await f.trial('log', '-1', '--format=%P')).trim().split(' ')).toHaveLength(2);
	expect(await f.land()).toMatchObject({ status: 200, body: { state: 'landed' } });
	const [b, a, c] = (await read(f.root)).segments;
	expect([b.props, a.props, c.props]).toEqual([props('b', '라이브가 고친 옆 구간'), props('a', '고친 부제'), props('c')]);
}, 240_000);

it('직접 만든 작업 사본에는, git merge가 충돌로 낸 파일과 충돌로 내지 않은 덱을 갈라 알린다', async () => {
	const at = 'decks/other/deck.json';
	const other = (value: string) => ({ [at]: format({ ...deck(plain('x', value), plain('y')), id: 'other' }) });
	const f = await openChanges(start(), other('처음'));
	const own = join(f.dir, 'by-hand');
	await f.git('worktree', 'add', '-q', '-b', 'by-hand', own);
	await f.put(own, { [path]: format(edit(start(), sub('A에서 고친 부제'))), ...other('실험 제목') });
	await gitIn(own)('commit', '-qam', '부제를 고침');
	await f.commitLive({ [path]: format(use(start(), 'B')), ...other('라이브 제목') });
	const origin = 'http://127.0.0.1:3679';
	const response = await f.writes.land(new Request(origin + HUB_LAND_PATH, {
		method: 'POST', body: JSON.stringify({ branch: 'by-hand' }),
		headers: { origin, 'content-type': 'application/json', [HUB_COMMAND_VERSION_HEADER]: HUB_COMMAND_VERSION }
	}));
	expect({ status: response.status, body: await response.json() }).toMatchObject({ status: 409, body: { code: 'conflict', message: [
		'직접 만든 작업 사본에서 main과의 충돌을 푼 뒤 다시 반영하세요.',
		path + ' · 구간 a · 줄로 합치면 고친 것이 다른 버전이나 다른 구간에 들어갑니다.', at,
		'까닭을 적은 덱에서는 git merge가 그 자리를 충돌로 표시하지 않습니다. 합친 뒤 고친 것이 제 버전과 제 구간에 있는지 보고 옮기세요.'
	].join('\n') } });
}, 240_000);
