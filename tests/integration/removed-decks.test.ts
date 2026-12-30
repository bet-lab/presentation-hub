/** 지운 덱의 목록을 실제 Git 이력에서 읽는다. 갈라졌다 합친 이력과 이름을 바꾼 이력은 커밋한 때를 정해 재현한다. */
import { execFile } from 'node:child_process';
import { mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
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
				return readRemovedDecks(list) ?? { decks: [], since: null, shallow: false };
			}
		};
	}
	const save = (second: number, files: Record<string, string | null>, who?: string) => commit(root, second, files, who);
	const head = async () => (await gitIn(root)('rev-parse', 'HEAD')).trim();
	return { dir, root, git: gitIn(root), dated, commit, save, start, head, workspaces };
}
/** 화면이 목록에서 얻은 커밋으로 보내는 되돌리기다. latest가 거짓이면 지운 직후 알림의 되돌리기다. */
async function restore(service: ReturnType<typeof createWriteService>, id: string, undelete: string, latest = true) {
	const response = await service.decks(new Request(origin + '/api/decks/' + id, {
		method: 'POST', body: JSON.stringify(latest ? { undelete, latest } : { undelete }), headers: { origin, 'content-type': 'application/json', 'if-none-match': '*' }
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
			{ id: 'two', title: '둘째 발표', at: at(120), by: expect.stringContaining('나래'), commit: second, why: null },
			{ id: 'one', title: '첫 발표', at: at(60), by: '가람', commit: first, why: null }
		], since: null, shallow: false });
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
		expect((await list()).decks).toEqual([{ id: 'book', title: 'book', at: at(180), by: '나래', commit: last, why: null }]);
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
			{ id: 'book', title: '고친 책', at: at(120), by: '나래', commit: gone, why: null },
			{ id: 'early', title: 'early', at: at(30), by: '가람', commit: early, why: null }
		]);
		expect(await restore(service, 'book', gone)).toBe(201);
		expect(await git('show', 'HEAD:' + file('book'))).toBe(deck('book', '고친 책'));
		expect(ids(await list())).toEqual(['early']);
	});

	it('되돌리기가 받지 않는 삭제는 까닭과 함께 보이고, 합치며 버린 편집이 있으면 앞의 판을 권하지 않는다', async () => {
		const { save, start, git, dated, root } = await fixture();
		await save(0, {
			[file('mixed')]: deck('mixed'), [file('partial')]: deck('partial'), 'decks/partial/notes.txt': '메모',
			[file('pair-a')]: deck('pair-a', '가'), [file('pair-b')]: deck('pair-b', '나나'), [file('merged')]: deck('merged'), [file('plain')]: deck('plain')
		});
		const mixed = await save(60, { 'decks/mixed': null, 'write-tests/a.json': '{"title":"후"}' });
		const partial = await save(120, { [file('partial')]: null });
		const pair = await save(180, { 'decks/pair-a': null, 'decks/pair-b': null });
		await git('checkout', '-qb', 'other');
		await save(240, { 'decks/merged': null });
		await git('checkout', '-q', 'main');
		await save(300, { [file('merged')]: deck('merged', '지우는 동안 고친 덱') });
		await expect(dated(root, 360, '나래', 'merge', '-q', '--no-ff', '-m', '합치기', 'other')).rejects.toThrow();
		await git('rm', '-rfq', 'decks/merged');
		const merged = await dated(root, 360, '나래', 'commit', '-qm', '합치기');
		const plain = await save(420, { 'decks/plain': null });
		const { list, service } = await start();
		const found = await list();
		expect(found.decks.map(({ id, title, at, by, commit, why }) => [id, title, at, by, commit, why])).toEqual([
			['plain', 'plain', at(420), '가람', plain, null], ['merged', '지우는 동안 고친 덱', at(360), '나래', merged, 'merge'],
			...['pair-a', 'pair-b'].map((id) => [id, id === 'pair-a' ? '가' : '나나', at(180), '가람', pair, 'mixed']),
			['partial', 'partial', at(120), '가람', partial, 'left'], ['mixed', 'mixed', at(60), '가람', mixed, 'mixed']
		]);
		// 까닭이 없는 줄은 지금의 되돌리기가 그대로 받는다.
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
		const merged = await dated(root, 300, '가람', 'commit', '-qm', '합치기');
		const { list, service } = await start();
		expect(Object.fromEntries((await list()).decks.map(({ id, commit, why }) => [id, [commit, why]]))).toEqual({
			edited: [merged, 'merge'], added: [merged, 'merge'], left: [merged, 'left'],
			// 지운 쪽이 이미 가진 편집이거나 되돌려 둔 편집이면 버린 것이 없다.
			same: [gone.same, null], reverted: [gone.reverted, null]
		});
		expect(await restore(service, 'same', gone.same)).toBe(201);
		expect(await git('show', 'HEAD:' + note('same'))).toBe('양쪽이 똑같이 고침\n');
	});

	it('한 허브가 되살린 삭제는 남기지 않고, 다른 허브가 고친 뒤 지운 판을 권한다', async () => {
		const { save, git, dated, root, start } = await fixture();
		const note = 'decks/book/record.md';
		const original = { [file('book')]: deck('book', '초판'), [note]: '초판 노트' };
		await save(0, original);
		await git('checkout', '-qb', 'other');
		await save(10, { [file('book')]: deck('book', '개정판'), [note]: '개정 노트' });
		const gone = await save(20, { 'decks/book': null }, '나래');
		await git('checkout', '-q', 'main');
		await save(30, { 'decks/book': null }, '가람');
		await save(40, original);
		await dated(root, 50, 'Presentation Hub', 'merge', '-q', '--no-ff', '-m', 'Merge content changes', 'other');
		const { list, service } = await start();
		expect((await list()).decks).toEqual([{ id: 'book', title: '개정판', at: at(20), by: '나래', commit: gone, why: null }]);
		expect(await restore(service, 'book', gone)).toBe(201);
		expect(await git('show', 'HEAD:' + note)).toBe('개정 노트');
	});

	it('두 허브가 따로 지웠으면 늦게 지운 쪽이 아니라 고친 뒤에 지운 쪽을 권하고, 둘 다 고쳤으면 새것을 권한다', async () => {
		const { save, git, dated, root, start } = await fixture();
		await save(0, Object.fromEntries(['one', 'both', 'none'].map((id) => [file(id), deck(id, '초판')])));
		await git('checkout', '-qb', 'other');
		await save(10, { [file('one')]: deck('one', '고친 판'), [file('both')]: deck('both', '저쪽에서 고친 판') });
		const early: Record<string, string> = {};
		for (const [i, id] of ['one', 'both', 'none'].entries()) early[id] = await save(20 + i, { ['decks/' + id]: null }, '나래');
		await git('checkout', '-q', 'main');
		await save(30, { [file('both')]: deck('both', '이쪽에서 고친 판') });
		const late: Record<string, string> = {};
		for (const [i, id] of ['one', 'both', 'none'].entries()) late[id] = await save(40 + i, { ['decks/' + id]: null }, '가람');
		await dated(root, 50, 'Presentation Hub', 'merge', '-q', '--no-ff', '-m', 'Merge content changes', 'other');
		const { list } = await start();
		expect(Object.fromEntries((await list()).decks.map(({ id, title, commit }) => [id, [title, commit]]))).toEqual({
			one: ['고친 판', early.one], both: ['이쪽에서 고친 판', late.both], none: ['초판', late.none]
		});
	});

	it('되살려 둔 덱을 합치며 없앴으면 되살리기 전의 삭제가 아니라 그 합치기가 지운 것이다', async () => {
		const { save, git, dated, root, start } = await fixture();
		await save(0, { [file('book')]: deck('book') });
		await save(10, { 'decks/book': null });
		await git('checkout', '-qb', 'other');
		await save(20, { [file('book')]: deck('book') });
		await git('checkout', '-q', 'main');
		await save(30, { 'write-tests/a.json': '{}' });
		await dated(root, 40, '나래', 'merge', '-q', '-s', 'ours', '--no-ff', '-m', '합치기', 'other');
		const { list } = await start();
		expect((await list()).decks).toMatchObject([{ id: 'book', at: at(40), by: '나래', why: 'merge' }]);
	});

	it('목록에서 온 되돌리기는 저장 차례 안에서 마지막 삭제인지 다시 확인한다', async () => {
		const { save, git, start } = await fixture();
		await save(0, { [file('book')]: deck('book', '초판') });
		const first = await save(10, { 'decks/book': null });
		const { service, list } = await start();
		const send = async (method: string, body?: object, tag?: string) => service.decks(new Request(origin + '/api/decks/book', {
			method, body: body && JSON.stringify(body),
			headers: { origin, 'content-type': 'application/json', ...(tag ? { 'if-match': tag } : { 'if-none-match': '*' }) }
		}), { id: 'book' });
		const made = await send('POST', { deck: JSON.parse(deck('book', '개정판')) });
		expect((await send('POST', { undelete: first, latest: true })).status).toBe(412);
		expect((await send('DELETE', undefined, made.headers.get('etag') ?? '')).status).toBe(200);
		const [row] = (await list()).decks;
		const refused = await send('POST', { undelete: first, latest: true });
		expect([refused.status, await refused.json()]).toEqual([409, { message: '그 사이 삭제 기록이 바뀌어 되돌리지 않았습니다. 목록에서 다시 골라 주세요.', changed: true }]);
		expect(await git('ls-tree', '-r', 'HEAD', 'decks')).toBe('');
		for (const body of [{ undelete: first, latest: false }, { undelete: first, latest: true, more: 1 }]) expect((await send('POST', body)).status).toBe(400);

		// 낡은 것과 새것이 함께 와도 낡은 것은 어느 차례에서든 거절된다.
		const [stale, fresh] = await Promise.all([first, row.commit].map((commit) => restore(service, 'book', commit)));
		expect([409, 412]).toContain(stale);
		expect(fresh).toBe(201);
		expect(JSON.parse(await git('show', 'HEAD:' + file('book'))).title).toBe('개정판');
	});

	it('실험이 되살린 삭제는 따라잡기로 라이브의 삭제가 들어와도 실험의 것이 아니다', async () => {
		const { dir, git, save, commit, dated, start, workspaces } = await fixture();
		const original = { [file('book')]: deck('book', '초판') };
		await save(0, original);
		const paper = join(dir, 'paper');
		await git('worktree', 'add', '-qb', 'paper', paper);
		workspaces.push({ name: 'paper', path: paper, openable: true });
		await commit(paper, 10, { 'decks/book': null }, '가람');
		await commit(paper, 20, original);
		await save(30, { [file('book')]: deck('book', '개정판') });
		const gone = await save(40, { 'decks/book': null }, '나래');
		await dated(paper, 50, 'Presentation Hub', 'merge', '-q', '--no-ff', '-m', 'Merge live into experiment', 'main');
		const { list } = await start();
		expect((await list()).decks).toMatchObject([{ title: '개정판', by: '나래', commit: gone }]);
		expect(await list('paper')).toEqual({ decks: [], since: null, shallow: false });
	});

	it('이름을 바꾼 뒤 옛 id로 새로 만든 덱은 합치며 사라져도 보인다', async () => {
		const { save, git, dated, root, start } = await fixture();
		const old = deck('old', '기존 자료');
		await save(0, { [file('old')]: old });
		await git('mv', 'decks/old', 'decks/new');
		await save(10, { [file('new')]: old.replace('"id": "old"', '"id": "new"') });
		await save(20, { [file('old')]: deck('old', '다른 자료') });
		await git('checkout', '-qb', 'other');
		await save(30, { 'write-tests/other.json': '{}' });
		await git('checkout', '-q', 'main');
		await save(40, { 'write-tests/main.json': '{}' });
		await git('merge', '-q', '--no-commit', '--no-ff', 'other');
		await git('rm', '-rfq', 'decks/old');
		await dated(root, 50, '나래', 'commit', '-qm', '합치며 삭제');
		const { list } = await start();
		expect((await list()).decks).toMatchObject([{ id: 'old', title: '다른 자료', at: at(50), by: '나래', why: 'merge' }]);
	});

	it('한쪽이 이름을 바꾸는 동안 다른 쪽이 옛 이름으로 고친 덱은 합친 뒤에도 지운 덱이 아니다', async () => {
		const { save, git, dated, root, start, head } = await fixture();
		await save(0, { [file('old')]: deck('old', '발표') });
		await git('checkout', '-qb', 'other');
		await save(10, { [file('old')]: deck('old', '발표', '고침') });
		await git('checkout', '-q', 'main');
		await git('mv', 'decks/old', 'decks/new');
		await save(20, {});
		await dated(root, 30, 'Presentation Hub', 'merge', '-q', '--no-ff', '-m', 'Merge content changes', 'other');
		expect((await git('ls-tree', '-r', '--name-only', 'HEAD', 'decks')).trim()).toBe('decks/new/deck.json');
		const { list } = await start();
		expect((await list()).decks).toEqual([]);
		// 이름을 바꾼 커밋이 읽은 범위의 앞에 있어도 같다.
		expect((await removedDecks({ root, head: await head() }, { commits: 1 })).removed).toEqual([]);
	});

	/** 한 허브는 개정판을 저장하고 지운 뒤 저장을 이어 가고, 뒤처진 다른 허브는 초판을 지웠다. 둘을 합친다. */
	async function behind(saves: number) {
		const made = await fixture();
		const { save, git, dated, root } = made;
		const record = 'decks/book/record.md';
		await save(0, { [file('book')]: deck('book', '초판'), [record]: '초판 기록' });
		await git('branch', 'stale');
		await save(1, { [file('book')]: deck('book', '개정판'), [record]: '개정 기록' });
		const real = await save(2, { 'decks/book': null }, '나래');
		const stream = Array.from({ length: saves }, (_, i) => `commit refs/heads/main\ncommitter 가람 <a@example.invalid> ${at(3 + i) / 1000} +0000\n`
			+ `data 0\n${i ? '' : 'from ' + real + '\n'}M 100644 inline write-tests/count.txt\ndata <<END\n${i}\nEND\n\n`).join('');
		const importing = run('git', ['-C', root, 'fast-import', '--quiet']);
		importing.child.stdin?.end(stream);
		await importing;
		await git('reset', '-q', '--hard', 'HEAD');
		await git('checkout', '-q', 'stale');
		const stale = await save(saves + 10, { 'decks/book': null }, '가람');
		await git('checkout', '-q', 'main');
		const last = await dated(root, saves + 11, 'Presentation Hub', 'merge', '-q', '--no-ff', '-m', 'Merge content changes', 'stale');
		return { ...made, real, stale, last };
	}

	it('마지막 삭제가 읽는 한도의 앞에 있으면, 한도 안에 있는 앞선 판의 삭제를 대신 보이지 않는다', async () => {
		const { git, start, root, real, stale, last } = await behind(10_001);
		expect((await removedDecks({ root, head: last })).removed).toMatchObject([{ id: 'book', commit: real }]);
		const { list, service } = await start();
		expect(await list()).toEqual({ decks: [], since: expect.any(Number), shallow: false });
		// 앞서 받은 목록이나 다른 허브의 알림에 남은 커밋도 받지 않는다.
		for (const latest of [true, false]) expect(await restore(service, 'book', stale, latest)).toBe(409);
		expect(await git('ls-tree', '-r', 'HEAD', 'decks')).toBe('');
	});

	it('이력의 일부만 있어 마지막 삭제를 가릴 수 없으면 되돌리지 않고 까닭을 준다', async () => {
		const { git, start, root, real, stale } = await behind(3);
		// 개정판을 지운 커밋까지 이력이 없는 저장소로 만든다.
		await writeFile(join(root, '.git/shallow'), await git('rev-parse', 'HEAD^1~1', 'stale~1'));
		expect((await git('rev-list', 'HEAD')).includes(real)).toBe(false);
		const { list, service } = await start();
		expect(await list()).toMatchObject({ decks: [{ id: 'book', why: 'unsure' }], shallow: true });
		for (const latest of [true, false]) expect(await restore(service, 'book', stale, latest)).toBe(409);
		expect(await git('ls-tree', '-r', 'HEAD', 'decks')).toBe('');
	});

	it('목록이 싣지 않는 오래된 삭제는 목록에서 온 되돌리기로도 받지 않는다', async () => {
		const { save, start, git } = await fixture();
		const more = Array.from({ length: 50 }, (_, i) => 'book-' + i);
		await save(0, Object.fromEntries(['book', ...more].map((id) => [file(id), deck(id)])));
		const old = await save(10, { 'decks/book': null });
		await save(20, Object.fromEntries(more.map((id) => ['decks/' + id, null])));
		const { list, service } = await start();
		const shown = ids(await list());
		expect([shown.length, shown.includes('book')]).toEqual([50, false]);
		expect(await restore(service, 'book', old)).toBe(409);
		expect(await git('ls-tree', '-r', 'HEAD', 'decks')).toBe('');
	});

	it('지운 직후의 되돌리기도 그사이 고쳐서 다시 지운 덱이면 받지 않고, 같은 판을 지운 것이면 받는다', async () => {
		const { save, start, git, dated, root } = await fixture();
		await save(0, { [file('book')]: deck('book', '초판') });
		const old = await save(10, { 'decks/book': null });
		await save(20, { [file('book')]: deck('book', '개정판') });
		// 두 허브가 같은 판을 따로 지웠다. 어느 쪽의 알림을 눌러도 같은 덱이 돌아온다.
		await git('checkout', '-qb', 'other');
		const theirs = await save(30, { 'decks/book': null }, '나래');
		await git('checkout', '-q', 'main');
		const ours = await save(40, { 'decks/book': null });
		await dated(root, 50, 'Presentation Hub', 'merge', '-q', '--no-ff', '-m', 'Merge content changes', 'other');
		const { service } = await start();
		const undo = (commit: string) => restore(service, 'book', commit, false);
		expect(await undo(old)).toBe(409);
		expect(await git('ls-tree', '-r', 'HEAD', 'decks')).toBe('');
		for (const commit of [theirs, ours]) {
			expect(await undo(commit)).toBe(201);
			expect(JSON.parse(await git('show', 'HEAD:' + file('book'))).title).toBe('개정판');
			await save(60, { 'decks/book': null });
		}
	});

	it('이름만 남은 빈 폴더에는 되돌리고, 파일이 든 폴더는 까닭을 보이고 건드리지 않는다', async () => {
		const { root, save, start, git } = await fixture();
		const folder = join(root, 'decks/book');
		const local = join(folder, 'memo.local');
		await save(0, { '.gitignore': '*.local\n.DS_Store\n', [file('book')]: deck('book') });
		const commit = await save(10, { 'decks/book': null });
		await mkdir(folder, { recursive: true });
		await writeFile(local, '메모');
		const { list, service } = await start();
		expect((await list()).decks).toMatchObject([{ id: 'book', why: 'left' }]);
		expect(await restore(service, 'book', commit)).toBe(412);
		expect(await readFile(local, 'utf8')).toBe('메모');
		await rm(local);
		await writeFile(join(folder, '.DS_Store'), 'Finder');
		expect((await list()).decks).toMatchObject([{ id: 'book', commit, why: null }]);
		expect(await restore(service, 'book', commit)).toBe(201);
		expect(await git('show', 'HEAD:' + file('book'))).toBe(await readFile(join(root, file('book')), 'utf8'));
		expect(await git('status', '--porcelain')).toBe('');
	});

	it('decks가 저장소 밖을 가리키는 링크면 그 안이 비었어도 되돌리지 않는다', async () => {
		const { root, dir, save, start } = await fixture();
		await save(0, { [file('book')]: deck('book') });
		const commit = await save(10, { 'decks/book': null });
		const outside = join(dir, 'outside');
		await mkdir(join(outside, 'book'), { recursive: true });
		await rm(join(root, 'decks'), { recursive: true, force: true });
		await symlink(outside, join(root, 'decks'));
		const { list, service } = await start();
		expect((await list()).decks).toMatchObject([{ id: 'book', why: 'left' }]);
		for (const latest of [true, false]) expect(await restore(service, 'book', commit, latest)).not.toBe(201);
		expect(await readdir(join(outside, 'book'))).toEqual([]);
	});

	it('얕은 복제본이면 이력의 일부만 보았다고 답한다', async () => {
		const { root, dir, save } = await fixture();
		await save(0, { [file('book')]: deck('book'), [file('late')]: deck('late') });
		await save(20, { 'decks/book': null });
		const last = await save(40, { 'decks/late': null });
		const shallow = join(dir, 'shallow');
		await run('git', ['clone', '-q', '--depth', '2', 'file://' + root, shallow]);
		const { removed, ...rest } = await removedDecks({ root: shallow, head: last }, { commits: 100, rows: 50 });
		expect([removed.map(({ id }) => id), rest]).toEqual([['late'], { since: at(20), shallow: true }]);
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
		expect((await list('paper')).decks).toEqual([{ id: 'trial', title: 'trial', at: at(60), by: '나래', commit: inside, why: null }]);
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
