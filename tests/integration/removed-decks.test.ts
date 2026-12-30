/** 지운 덱의 목록을 실제 Git 이력에서 읽는다. 갈라졌다 합친 이력과 이름을 바꾼 이력은 커밋한 때를 정해 재현한다. */
import { execFile } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { createWriteService } from '../../src/slices/content-landing/index.server.ts';
import { removedDecks } from '../../src/slices/content-landing/removed-decks.server.ts';
import { readRemovedDecks, type RemovedDecksJson } from '../../src/slices/deck-catalog/removed-decks.wire.ts';
import { deckSaveApi } from '../../src/slices/deck-editing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { gitIn } from '../helpers/content-repo.ts';

const run = promisify(execFile);
const origin = 'https://hub.example';
const file = (id: string) => 'decks/' + id + '/deck.json';
const at = (second: number) => Date.UTC(2026, 0, 1) + second * 1000;
const segment = (id: string, title = id) => ({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [] });
/** 이름만 바꾼 덱을 Git이 알아보도록 본문을 넉넉히 둔다. */
const deck = (id: string, title = id, mark = '처음') => JSON.stringify({
	v: 1, id, title, canvas: { w: 1280, h: 720 }, theme: 'default',
	segments: [segment('a', mark), ...Array.from({ length: 8 }, (_, i) => segment(id + '-' + title.length + '-' + i, title + i))]
}, null, 2) + '\n';

async function fixture() {
	const { dir, cleanup } = await tempDir('ph-removed-decks-');
	const close = [cleanup];
	onTestFinished(async () => {
		await cleanAll(close.toReversed());
		vi.unstubAllEnvs();
	});
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);

	/** 정한 초에 정한 사람이 커밋을 만드는 명령 하나를 돌리고 새 HEAD를 준다. */
	async function dated(root: string, second: number, who: string, ...args: string[]) {
		const { PATH, HOME } = process.env;
		await run('git', ['-c', 'user.name=' + who, '-c', 'user.email=someone@example.invalid', '-c', 'core.hooksPath=/dev/null', '-C', root, ...args], {
			env: { PATH, HOME, GIT_CONFIG_NOSYSTEM: '1', GIT_COMMITTER_DATE: new Date(at(second)).toISOString() }
		});
		return (await gitIn(root)('rev-parse', 'HEAD')).trim();
	}
	/** null은 지울 파일이나 폴더다. */
	async function commit(root: string, second: number, files: Record<string, string | null>, who = '가람') {
		for (const [name, text] of Object.entries(files)) {
			if (text === null) await rm(join(root, name), { recursive: true });
			else {
				await mkdir(dirname(join(root, name)), { recursive: true });
				await writeFile(join(root, name), text);
			}
		}
		await gitIn(root)('add', '-A');
		return dated(root, second, who, 'commit', '-qm', '저장');
	}
	const [hubRoot, root] = await Promise.all(['hub', 'live'].map(async (name) => {
		const root = join(dir, name);
		await mkdir(root);
		await gitIn(root)('init', '-q', '-b', 'main');
		await commit(root, -1, { 'write-tests/a.json': '{"title":"전"}' });
		return root;
	}));
	const workspaces: { name: string; path: string; openable: boolean }[] = [];
	async function start() {
		const scenes = async () => ({ scenes: [] });
		const service = createWriteService({ hubRoot, contentRoot: root }, {
			readCheckout, listWorkspaces: async () => ({ workspaces }), validate: async () => true,
			decks: { ...deckSaveApi(scenes, scenes), workspaceChanged: vi.fn(), workspaceSaved: vi.fn() }
		}, { testResources: true });
		close.push(service.close);
		expect(await service.ready).toEqual({});
		return {
			service,
			async list(name?: string): Promise<RemovedDecksJson> {
				const response = await service.removedDecks(new Request(origin + '/removed'), { name });
				const text = await response.text();
				expect(response.status, text).toBe(200);
				expect(response.headers.get('cache-control')).toBe('no-store');
				const list: unknown = JSON.parse(text);
				// 화면의 해석기가 서버의 답을 빠짐없이 읽는다.
				expect(readRemovedDecks(list)).toEqual(list);
				return readRemovedDecks(list) ?? { decks: [], since: null };
			}
		};
	}
	const save = (second: number, files: Record<string, string | null>, who?: string) => commit(root, second, files, who);
	const head = async () => (await gitIn(root)('rev-parse', 'HEAD')).trim();
	return { dir, root, git: gitIn(root), dated, commit, save, start, head, workspaces };
}
/** 화면이 목록에서 얻은 커밋으로 보내는 되돌리기다. */
async function restore(service: ReturnType<typeof createWriteService>, id: string, undelete: string) {
	const response = await service.decks(new Request(origin + '/api/decks/' + id, {
		method: 'POST', body: JSON.stringify({ undelete }), headers: { origin, 'content-type': 'application/json', 'if-none-match': '*' }
	}), { id });
	return response.status;
}
const ids = ({ decks }: RemovedDecksJson) => decks.map(({ id }) => id);

describe('지운 덱의 목록', { timeout: 60_000 }, () => {
	it('제목과 지운 때, 지운 사람을 새것부터 주고 지금 있는 덱은 싣지 않는다', async () => {
		const { save, start } = await fixture();
		await save(0, { [file('one')]: deck('one', '첫 발표'), [file('two')]: deck('two', '둘째 발표'), [file('kept')]: deck('kept') });
		const first = await save(60, { 'decks/one': null }, '가람');
		const second = await save(120, { 'decks/two': null }, '나래 <narae@example.com>');
		const { list } = await start();
		const found = await list();
		expect(found).toEqual({ decks: [
			{ id: 'two', title: '둘째 발표', at: at(120), by: expect.stringContaining('나래'), commit: second },
			{ id: 'one', title: '첫 발표', at: at(60), by: '가람', commit: first }
		], since: null });
		expect(JSON.stringify(found)).not.toContain('example');
	});

	it('허브가 스스로 지운 덱에는 이름을 적지 않고, 읽을 수 없는 덱은 id로 부른다', async () => {
		const { save, start } = await fixture();
		await save(0, { [file('broken')]: '<<<<<<< ours\n', [file('untitled')]: '{"title":3}' });
		await save(60, { 'decks/broken': null }, 'Presentation Hub');
		await save(120, { 'decks/untitled': null });
		const { list } = await start();
		expect((await list()).decks.map(({ id, title, by }) => [id, title, by])).toEqual([['untitled', 'untitled', '가람'], ['broken', 'broken', null]]);
	});

	it('지우고 되살리고 다시 지운 덱은 마지막 삭제 한 줄만 보이고, 되살리거나 같은 이름으로 새로 만든 덱은 빠진다', async () => {
		const { save, start } = await fixture();
		const text = deck('book');
		await save(0, { [file('book')]: text, [file('back')]: deck('back'), [file('fresh')]: deck('fresh') });
		await save(60, { 'decks/book': null });
		await save(120, { [file('book')]: text });
		const last = await save(180, { 'decks/book': null }, '나래');
		await save(240, { 'decks/back': null });
		await save(300, { [file('back')]: deck('back') });
		await save(360, { 'decks/fresh': null });
		await save(420, { [file('fresh')]: deck('fresh', '새로 만든 덱') });
		const { list } = await start();
		expect((await list()).decks).toEqual([{ id: 'book', title: 'book', at: at(180), by: '나래', commit: last }]);
	});

	it('이름을 바꾼 덱은 지운 덱이 아니고, 새 이름으로 지우면 그 이름 하나만 보인다', async () => {
		const { save, start, git, dated, root } = await fixture();
		await save(0, { [file('old')]: deck('old', '발표'), [file('first')]: deck('first', '연습') });
		const rename = async (second: number, from: string, to: string, title: string) => {
			await git('mv', 'decks/' + from, 'decks/' + to);
			await writeFile(join(root, file(to)), deck(from, title).replace(`"id": "${from}"`, `"id": "${to}"`));
			await git('add', '-A');
			return dated(root, second, '가람', 'commit', '-qm', '이름 바꾸기');
		};
		await rename(60, 'old', 'new', '발표');
		await rename(120, 'first', 'second', '연습');
		const gone = await save(180, { 'decks/second': null });
		const { list } = await start();
		expect((await list()).decks.map(({ id, commit }) => [id, commit])).toEqual([['second', gone]]);
	});

	it('이름을 바꾼 뒤 옛 이름으로 새로 만들었다가 지운 덱은 보인다', async () => {
		const { save, start, git } = await fixture();
		await save(0, { [file('old')]: deck('old', '발표') });
		await git('mv', 'decks/old', 'decks/new');
		await save(60, {});
		await save(120, { [file('old')]: deck('old', '다른 발표') });
		const gone = await save(180, { 'decks/old': null });
		const { list } = await start();
		expect((await list()).decks).toMatchObject([{ id: 'old', title: '다른 발표', commit: gone }]);
	});

	it('다른 허브에서 지운 뒤 합쳐 들어온 덱은 지운 커밋과 그때 지운 사람으로 보인다', async () => {
		const { save, start, git, dated, root } = await fixture();
		await save(0, { [file('book')]: deck('book'), [file('early')]: deck('early'), [file('kept')]: deck('kept') });
		await git('branch', 'stale');
		const early = await save(30, { 'decks/early': null });
		await git('checkout', '-qb', 'other');
		// 다른 허브가 고치고 지웠다. 이 허브에는 고치기 전의 판이 있다.
		await save(60, { [file('book')]: deck('book', '고친 책') }, '나래');
		const gone = await save(120, { 'decks/book': null }, '나래');
		await git('checkout', '-q', 'main');
		await save(180, { [file('kept')]: deck('kept', '고침') });
		await dated(root, 240, 'Presentation Hub', 'merge', '-q', '--no-ff', '-m', 'Merge content changes', 'other');
		// 오래된 갈래를 나중에 합쳐도 그때 지운 것이 되지 않는다.
		await git('checkout', '-q', 'stale');
		await save(200, { 'write-tests/b.json': '{}' });
		await git('checkout', '-q', 'main');
		await dated(root, 300, 'Presentation Hub', 'merge', '-q', '--no-ff', '-m', 'Merge content changes', 'stale');
		const { list, service } = await start();
		expect((await list()).decks).toEqual([
			{ id: 'book', title: '고친 책', at: at(120), by: '나래', commit: gone }, { id: 'early', title: 'early', at: at(30), by: '가람', commit: early }
		]);
		expect(await restore(service, 'book', gone)).toBe(201);
		expect(await git('show', 'HEAD:' + file('book'))).toBe(deck('book', '고친 책'));
		expect(ids(await list())).toEqual(['early']);
	});

	it('되돌리기가 받지 않는 삭제는 보이되 커밋을 주지 않고, 합치며 버린 편집이 있으면 앞의 판을 권하지 않는다', async () => {
		const { save, start, git, dated, root } = await fixture();
		await save(0, {
			[file('mixed')]: deck('mixed'), [file('partial')]: deck('partial'), 'decks/partial/notes.txt': '메모',
			[file('pair-a')]: deck('pair-a', '가'), [file('pair-b')]: deck('pair-b', '나나'), [file('merged')]: deck('merged'), [file('plain')]: deck('plain')
		});
		await save(60, { 'decks/mixed': null, 'write-tests/a.json': '{"title":"후"}' });
		await save(120, { [file('partial')]: null });
		await save(180, { 'decks/pair-a': null, 'decks/pair-b': null });
		await git('checkout', '-qb', 'other');
		await save(240, { 'decks/merged': null });
		await git('checkout', '-q', 'main');
		await save(300, { [file('merged')]: deck('merged', '지우는 동안 고친 덱') });
		await expect(dated(root, 360, '나래', 'merge', '-q', '--no-ff', '-m', '합치기', 'other')).rejects.toThrow();
		await git('rm', '-rfq', 'decks/merged');
		await dated(root, 360, '나래', 'commit', '-qm', '합치기');
		const plain = await save(420, { 'decks/plain': null });
		const { list, service } = await start();
		const found = await list();
		expect(found.decks.map(({ id, title, at, by, commit }) => [id, title, at, by, commit])).toEqual([
			['plain', 'plain', at(420), '가람', plain], ['merged', '지우는 동안 고친 덱', at(360), '나래', null],
			...['pair-a', 'pair-b'].map((id) => [id, id === 'pair-a' ? '가' : '나나', at(180), '가람', null]),
			['partial', 'partial', at(120), '가람', null], ['mixed', 'mixed', at(60), '가람', null]
		]);
		// 커밋을 준 줄은 지금의 되돌리기가 그대로 받는다.
		expect(await restore(service, 'plain', plain)).toBe(201);
		expect(ids(await list())).not.toContain('plain');
	});

	it('합치며 버린 편집이 덱 파일이 아니라 첨부에만 있어도 앞의 판을 권하지 않는다', async () => {
		const { save, start, git, dated, root } = await fixture();
		const note = (id: string) => 'decks/' + id + '/record.md';
		const all = ['edited', 'added', 'left', 'same', 'reverted'];
		await save(0, Object.fromEntries(all.flatMap((id) => [[file(id), deck(id)], [note(id), '처음\n']])));
		await git('checkout', '-qb', 'other');
		await save(30, { [note('same')]: '양쪽이 똑같이 고침\n' });
		const gone: Record<string, string> = {};
		for (const [i, id] of all.entries()) gone[id] = await save(60 + i * 10, { ['decks/' + id]: null }, '나래');
		await git('checkout', '-q', 'main');
		await save(200, {
			[note('edited')]: '지우는 동안 고침\n', 'decks/added/requests/new.json': '{}', [note('left')]: '남긴 첨부\n',
			[note('same')]: '양쪽이 똑같이 고침\n', [note('reverted')]: '잠깐 고침\n'
		});
		await save(230, { [note('reverted')]: '처음\n' });
		await expect(dated(root, 300, '가람', 'merge', '-q', '--no-ff', '-m', '합치기', 'other')).rejects.toThrow();
		for (const id of ['edited', 'added', 'same']) await git('rm', '-rfq', '--ignore-unmatch', 'decks/' + id);
		await git('add', '-A');
		await dated(root, 300, '가람', 'commit', '-qm', '합치기');
		const { list, service } = await start();
		const rows = new Map((await list()).decks.map(({ id, at, commit }) => [id, [at, commit]]));
		expect(Object.fromEntries(rows)).toEqual({
			edited: [at(300), null], added: [at(300), null], left: [at(300), null],
			// 지운 쪽이 이미 가진 편집이거나 되돌려 둔 편집이면 버린 것이 없다.
			same: [at(90), gone.same], reverted: [at(100), gone.reverted]
		});
		expect(await restore(service, 'same', gone.same)).toBe(201);
		expect(await git('show', 'HEAD:' + note('same'))).toBe('양쪽이 똑같이 고침\n');
	});

	it('라이브와 실험의 목록을 가르고, 따라잡기로 들어온 라이브의 삭제는 실험의 것이 아니다', async () => {
		const { dir, save, start, git, commit, dated, workspaces } = await fixture();
		await save(0, Object.fromEntries(['before', 'live', 'trial', 'kept'].map((id) => [file(id), deck(id)])));
		await save(30, { 'decks/before': null });
		const paper = join(dir, 'paper');
		await git('worktree', 'add', '-qb', 'paper', paper);
		workspaces.push({ name: 'paper', path: paper, openable: true });
		const inside = await commit(paper, 60, { 'decks/trial': null }, '나래');
		await save(120, { 'decks/live': null });
		await dated(paper, 180, 'Presentation Hub', 'merge', '-q', '--no-ff', '-m', 'Merge live into experiment', 'main');
		const { list, service } = await start();
		expect(ids(await list())).toEqual(['live', 'before']);
		expect((await list('paper')).decks).toEqual([{ id: 'trial', title: 'trial', at: at(60), by: '나래', commit: inside }]);
		const ask = (name?: string, method = 'GET') => service.removedDecks(new Request(origin + '/removed', { method }), { name });
		expect((await ask('none')).status).toBe(404);
		expect((await ask('../paper')).status).toBe(404);
		expect((await ask(undefined, 'POST')).status).toBe(405);
	});

	it('읽은 커밋의 수나 줄의 수가 한도에 닿으면 언제 뒤의 것만 보이는지 알린다', async () => {
		const { root, save, head } = await fixture();
		await save(0, Object.fromEntries(['a', 'b', 'c'].map((id) => [file(id), deck(id)])));
		await save(60, { 'decks/a': null });
		await save(120, { 'decks/b': null });
		await save(180, { 'decks/c': null });
		const read = async (limits: { commits?: number; rows?: number }) => {
			const { removed, since } = await removedDecks({ root, head: await head() }, limits);
			return [removed.map(({ id }) => id), since];
		};
		expect(await read({})).toEqual([['c', 'b', 'a'], null]);
		expect(await read({ commits: 5, rows: 3 })).toEqual([['c', 'b', 'a'], null]);
		expect(await read({ commits: 2 })).toEqual([['c', 'b'], at(120)]);
		expect(await read({ rows: 1 })).toEqual([['c'], at(180)]);
	});
});
