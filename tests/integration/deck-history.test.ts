/** 덱의 판을 실제 Git 이력에서 읽는다. 갈라졌다 합친 이력은 커밋한 때와 부모를 정해 재현한다. */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { gitBytes } from '../../src/platform/git.server.ts';
import { createWriteService } from '../../src/slices/content-landing/index.server.ts';
import { deckSaveApi } from '../../src/slices/deck-editing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { gitIn } from '../helpers/content-repo.ts';

const run = promisify(execFile);
const origin = 'https://hub.example';
const file = (id: string) => 'decks/' + id + '/deck.json';
const tagOf = (text: string) => '"' + createHash('sha256').update(text).digest('hex') + '"';
const segment = (id: string, title = id) => ({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [] });
/** 구간마다 줄이 떨어져 있어 서로 다른 구간의 수정은 Git이 저절로 합친다. */
const deck = (id: string, ...segments: ReturnType<typeof segment>[]) => JSON.stringify({
	v: 1, id, title: '책', canvas: { w: 1280, h: 720 }, theme: 'default', segments
}, null, 2) + '\n';
const none = { added: [], removed: [], changed: [], moved: [], settings: [] };
const at = (second: number) => Date.UTC(2026, 0, 1) + second * 1000;

type Version = { commit: string; tag: string; at: number; from: number; count: number; kind: string; difference: object | null };
type History = { versions: Version[]; more: string | null };
const commits = ({ versions }: History) => versions.map(({ commit }) => commit);

/** 정한 초에 커밋을 만드는 명령 하나를 돌리고 새 HEAD를 준다. */
async function dated(root: string, second: number, ...args: string[]) {
	const { PATH, HOME } = process.env;
	const name = ['-c', 'user.name=hub-test', '-c', 'user.email=hub-test@example.invalid', '-c', 'core.hooksPath=/dev/null'];
	await run('git', [...name, '-C', root, ...args], {
		env: { PATH, HOME, GIT_CONFIG_NOSYSTEM: '1', GIT_COMMITTER_DATE: new Date(at(second)).toISOString() }
	});
	return (await gitIn(root)('rev-parse', 'HEAD')).trim();
}

/** 폴더의 파일을 그대로 커밋한다. null은 지운 파일이다. */
async function commitFiles(root: string, title: string, second: number, files: Record<string, string | null>) {
	for (const [name, text] of Object.entries(files)) {
		await mkdir(dirname(join(root, name)), { recursive: true });
		await (text === null ? unlink(join(root, name)) : writeFile(join(root, name), text));
	}
	await gitIn(root)('add', '-A');
	return dated(root, second, 'commit', '-qm', title);
}

async function fixture() {
	const { dir, cleanup } = await tempDir('ph-deck-history-');
	const close = [cleanup];
	onTestFinished(async () => {
		await cleanAll(close.toReversed());
		vi.unstubAllEnvs();
	});
	vi.stubEnv('HOME', dir);
	vi.stubEnv('XDG_CONFIG_HOME', dir);
	const [hubRoot, root] = await Promise.all(['hub', 'live'].map(async (name) => {
		const root = join(dir, name);
		await mkdir(root);
		await gitIn(root)('init', '-q', '-b', 'main');
		await commitFiles(root, 'seed', -1, { 'write-tests/a.json': '{"title":"전"}' });
		return root;
	}));
	const workspaces: { name: string; path: string; openable: boolean }[] = [];

	async function start(contentRoot = root) {
		const scenes = async () => ({ scenes: [] });
		const service = createWriteService({ hubRoot, contentRoot }, {
			readCheckout, listWorkspaces: async () => ({ workspaces }), validate: async () => true,
			decks: { ...deckSaveApi(scenes, scenes), workspaceChanged: vi.fn(), workspaceSaved: vi.fn() }
		}, { testResources: true });
		close.push(service.close);
		expect(await service.ready).toEqual({});
		const get = (id: string, o: { name?: string; commit?: string } = {}, query = '') =>
			service.decks(new Request(origin + '/history' + query), { id, history: true, ...o });
		const list = async (id: string, name?: string, query?: string): Promise<History> => {
			const response = await get(id, { name }, query);
			const text = await response.text();
			expect(response.status, text).toBe(200);
			expect(response.headers.get('cache-control')).toBe('no-store');
			return JSON.parse(text);
		};
		return { service, get, list };
	}
	const save = (title: string, second: number, files: Record<string, string | null>) => commitFiles(root, title, second, files);
	return { dir, root, git: gitIn(root), save, start, workspaces };
}

describe('덱의 판', { timeout: 60_000 }, () => {
	it('저장과 이동, 삭제와 되돌리기의 때와 종류, 차이를 새것부터 준다', async () => {
		const { git, save, start } = await fixture();
		const first = deck('book', segment('a'), segment('b'));
		const second = deck('book', segment('a', '둘'), segment('b'));
		const third = deck('book', segment('a', '셋'), segment('b'));
		const rest = deck('book', segment('b'));
		const made = await save('덱 book 생성', 0, { [file('book')]: first });
		const other = await save('덱 article 생성', 10, { [file('article')]: deck('article', segment('z')) });
		await save('덱 book 저장 (setProps)', 60, { [file('book')]: second });
		const saved = await save('덱 book 저장 (setProps ×2)', 120, { [file('book')]: third });
		const moved = await save('덱 book 구간 1개 이동 (받은 덱 article)', 180, {
			[file('book')]: rest, [file('article')]: deck('article', segment('z'), segment('a', '셋'))
		});
		const back = await save('덱 book 구간 1개 이동 되돌리기 (받은 덱 article)', 240, {
			[file('book')]: third, [file('article')]: deck('article', segment('z'))
		});
		const removed = await save('덱 book 삭제', 300, { [file('book')]: null });
		const { list, get } = await start();
		const single = (second: number) => ({ at: at(second), from: at(second), count: 1, by: 'hub-test' });
		expect(await list('book')).toEqual({
			versions: [
				{ commit: removed, tag: '', ...single(300), kind: 'delete', difference: null },
				{ commit: back, tag: tagOf(third), ...single(240), kind: 'unmove', difference: { ...none, added: ['a'] } },
				{ commit: moved, tag: tagOf(rest), ...single(180), kind: 'move', difference: { ...none, removed: ['a'] } },
				{ commit: saved, tag: tagOf(third), at: at(120), from: at(60), count: 2, by: 'hub-test', kind: 'save', difference: { ...none, changed: ['a'] } },
				{ commit: made, tag: tagOf(first), ...single(0), kind: 'create', difference: { ...none, added: ['a', 'b'] } }
			],
			more: null
		});
		expect((await list('article')).versions.map(({ commit, kind, difference }) => [commit, kind, difference])).toEqual([
			[back, 'unmove', { ...none, removed: ['a'] }], [moved, 'move', { ...none, added: ['a'] }], [other, 'create', { ...none, added: ['z'] }]
		]);
		expect(await list('none')).toEqual({ versions: [], more: null });
		expect(commits(await list('book', undefined, '?before=' + moved))).toEqual([saved, made]);

		// 지운 덱의 앞 판도 원문의 바이트와 태그 그대로 연다.
		for (const [commit, text] of [[saved, third], [made, first], [back, third]]) {
			const response = await get('book', { commit });
			expect([response.status, response.headers.get('etag')]).toEqual([200, tagOf(text)]);
			expect(await response.text()).toBe(text);
		}
		// 지운 판, 이 덱을 건드리지 않은 커밋, 줄인 이름과 커밋이 아닌 이름은 모두 없는 판이다.
		const blob = (await git('rev-parse', 'HEAD:' + file('article'))).trim();
		for (const commit of [removed, other, saved.slice(0, 12), 'HEAD', 'HEAD~1', '1'.repeat(40), blob, '']) {
			expect((await get('book', { commit })).status, commit).toBe(404);
			expect((await get('book', {}, '?before=' + (commit === removed ? other : commit))).status, commit).toBe(404);
		}
		expect((await get('Book')).status).toBe(404);
	});

	it('실험을 앞당겨 합치거나 따라잡거나 한쪽만 남겨 합쳐도 양쪽의 저장이 차례대로 모두 있다', async () => {
		const { root, git, save, start } = await fixture();
		const middle = [segment('m1'), segment('m2'), segment('m3')];
		const book = (a: string, z: string) => ({ [file('book')]: deck('book', segment('a', a), ...middle, segment('z', z)) });
		// 같은 초에 한 저장도 부모가 자식보다 먼저 나오지 않아야 한다.
		const made = await save('덱 book 생성', 5, book('0', '0'));
		await git('checkout', '-qb', 'paper');
		await save('실험 작업 사본 저장', 5, book('e1', '0'));
		const e2 = await save('실험 작업 사본 저장', 5, book('e2', '0'));
		await git('checkout', '-q', 'main');
		const l1 = await save('덱 book 저장', 5, book('0', 'l1'));
		await git('checkout', '-q', 'paper');
		const caught = await dated(root, 5, 'merge', '-q', '-m', 'Merge live into experiment', 'main');
		expect(await readFile(join(root, file('book')), 'utf8')).toBe(book('e2', 'l1')[file('book')]);
		const e3 = await save('실험 작업 사본 저장', 5, book('e3', 'l1'));
		await git('checkout', '-q', 'main');
		await dated(root, 5, 'merge', '-q', '--ff-only', 'paper');
		const { list } = await start();
		const { versions } = await list('book');
		const found = commits({ versions, more: null });
		expect([found[0], found[1], found.at(-1)]).toEqual([e3, caught, made]);
		const row = (commit: string) => versions.find((version) => version.commit === commit);
		// 같은 줄기에서 이어진 저장만 묶고, 합치기는 첫 부모와 견준다.
		expect(row(l1)).toMatchObject({ kind: 'save', count: 1, difference: { ...none, changed: ['z'] } });
		expect(row(e2)).toMatchObject({ kind: 'files', difference: { ...none, changed: ['a'] } });
		expect(row(caught)).toMatchObject({ kind: 'merge', count: 1, difference: { ...none, changed: ['z'] } });
		expect(versions.reduce((sum, { count }) => sum + count, 0)).toBe(6);

		// 실험에서만 고친 덱을 합친 라이브에는 그 저장이 그대로 보이고 합치기는 끼지 않는다.
		await git('checkout', '-qb', 'third');
		const only = await save('실험 작업 사본 저장', 2000, book('e3', 'only'));
		await git('checkout', '-q', 'main');
		await save('덱 article 생성', 2001, { [file('article')]: deck('article') });
		await dated(root, 2002, 'merge', '-q', '-m', 'Merge content changes', 'third');
		expect((await list('book')).versions[0]).toMatchObject({ commit: only, kind: 'files' });
	});

	it.each(['ours', 'theirs', 'deleted'])('갈라진 덱의 한쪽만 남긴 합치기(%s)는 맨 위에 지금 덱의 판으로 보이고 버린 쪽과 견준다', async (kept) => {
		const { root, git, save, start } = await fixture();
		const book = (a: string, z: string) => deck('book', segment('a', a), segment('z', z));
		const made = await save('덱 book 생성', 0, { [file('book')]: book('0', '0') });
		await git('checkout', '-qb', 'paper');
		const experiment = book('실험', '0');
		// 버린 쪽의 저장이 남긴 쪽보다 늦어도 맨 위는 합친 판이다.
		const e = await save('실험 작업 사본 저장', kept === 'theirs' ? 2000 : 1000, { [file('book')]: experiment });
		await git('checkout', '-q', 'main');
		const live = book('0', '라이브');
		const l = await save(kept === 'deleted' ? '덱 book 삭제' : '덱 book 저장', kept === 'theirs' ? 1000 : 2000, {
			[file('book')]: kept === 'deleted' ? null : live
		});
		// 허브의 따라잡기처럼 실험에서 라이브를 합치며 파일 하나를 고르고, 라이브는 그대로 앞당긴다.
		await git('checkout', '-q', 'paper');
		await dated(root, 3000, 'merge', '-q', '-s', 'ours', '-m', 'Merge live into experiment', 'main');
		if (kept === 'theirs') {
			await writeFile(join(root, file('book')), live);
			await git('add', file('book'));
			await dated(root, 3000, 'commit', '-q', '--amend', '-m', 'Merge live into experiment');
		}
		const merged = (await git('rev-parse', 'HEAD')).trim();
		await git('checkout', '-q', 'main');
		await dated(root, 3000, 'merge', '-q', '--ff-only', 'paper');
		const { list, get } = await start();
		const { versions } = await list('book');
		const now = kept === 'theirs' ? live : experiment;
		expect(await readFile(join(root, file('book')), 'utf8')).toBe(now);
		expect(versions.map(({ commit }) => commit)).toEqual(kept === 'theirs' ? [merged, e, l, made] : [merged, l, e, made]);
		expect(versions[0]).toMatchObject({
			kind: 'merge', tag: tagOf(now), count: 1,
			difference: kept === 'deleted' ? { ...none, added: ['a', 'z'] } : { ...none, changed: ['a', 'z'] }
		});
		expect(await (await get('book', { commit: merged })).text()).toBe(now);
	});

	it('조상이 아닌 커밋은 읽지 않고, 실험의 이력은 그 실험의 HEAD에서 읽는다', async () => {
		const { dir, git, save, start, workspaces } = await fixture();
		const made = await save('덱 book 생성', 0, { [file('book')]: deck('book', segment('a')) });
		const paper = join(dir, 'paper');
		await git('worktree', 'add', '-qb', 'paper', paper);
		workspaces.push({ name: 'paper', path: paper, openable: true });
		const text = deck('book', segment('a', '실험'));
		const inside = await commitFiles(paper, '실험 작업 사본 저장', 1000, { [file('book')]: text });
		const later = await save('덱 book 저장', 2000, { [file('book')]: deck('book', segment('a', '라이브')) });
		const { list, get } = await start();
		expect(commits(await list('book'))).toEqual([later, made]);
		expect(commits(await list('book', 'paper'))).toEqual([inside, made]);
		expect(await (await get('book', { name: 'paper', commit: inside })).text()).toBe(text);
		expect((await get('book', { commit: inside })).status).toBe(404);
		expect((await get('book', { name: 'paper', commit: later })).status).toBe(404);
		expect((await get('book', { name: 'none' })).status).toBe(404);
	});

	it('양쪽이 같은 내용으로 고친 덱을 합친 뒤 곧 되돌려도 맨 위는 지금 덱이다', async () => {
		const { git, root, save, start } = await fixture();
		const [old, changed] = ['0', '고침'].map((title) => deck('book', segment('a', title)));
		const made = await save('덱 book 생성', 0, { [file('book')]: old });
		await git('checkout', '-qb', 'paper');
		const e = await save('덱 book 저장', 1000, { [file('book')]: changed });
		await git('checkout', '-q', 'main');
		const l = await save('덱 book 저장', 1100, { [file('book')]: changed });
		await dated(root, 1200, 'merge', '-q', '-m', 'Merge content changes', 'paper');
		const back = await save('덱 book 저장', 1300, { [file('book')]: old });
		const { versions } = await (await start()).list('book');
		expect(versions.map(({ commit, count, tag }) => [commit, count, tag])).toEqual([
			[back, 1, tagOf(old)], [l, 1, tagOf(changed)], [e, 1, tagOf(changed)], [made, 1, tagOf(old)]
		]);
	});

	it('다른 브랜치의 저장은 앞 판의 원문이 같고 때가 이어져도 한 묶음이 되지 않는다', async () => {
		const { git, root, save, start } = await fixture();
		const book = (title: string) => ({ [file('book')]: deck('book', segment('a', title)) });
		const made = await save('덱 book 생성', 0, book('0'));
		await git('checkout', '-qb', 'paper');
		await save('덱 book 저장', 1000, book('실험'));
		await save('덱 book 저장', 1100, book('0'));
		await git('checkout', '-q', 'main');
		const l = await save('덱 book 저장', 1200, book('라이브'));
		await dated(root, 3000, 'merge', '-q', '-m', 'Merge content changes', 'paper');
		const { versions } = await (await start()).list('book');
		expect(versions.map(({ commit, kind, count, from }) => [commit, kind, count, from]).slice(1)).toEqual([
			[l, 'save', 1, at(1200)], [made, 'create', 1, at(0)]
		]);
		expect(versions[0]).toMatchObject({ kind: 'merge', count: 1, difference: { ...none, changed: ['a'] } });
	});

	it('한쪽만 고친 덱을 합치면서 다시 고친 커밋도 합치기이고, 뒤에 이어진 바깥 커밋과 묶이지 않는다', async () => {
		const { git, root, save, start } = await fixture();
		const book = (title: string) => ({ [file('book')]: deck('book', segment('a', title)) });
		const made = await save('덱 book 생성', 0, book('0'));
		await git('checkout', '-qb', 'paper');
		const e = await save('덱 book 저장', 1000, book('실험'));
		await git('checkout', '-q', 'main');
		await save('덱 article 생성', 1100, { [file('article')]: deck('article') });
		await git('checkout', '-q', 'paper');
		await git('merge', '-q', '--no-commit', '--no-ff', 'main');
		const merged = await save('Merge live into experiment', 1200, book('합치며 고침'));
		expect((await git('rev-parse', 'HEAD^2')).trim()).not.toBe('');
		await git('checkout', '-q', 'main');
		await dated(root, 1200, 'merge', '-q', '--ff-only', 'paper');
		const outside = await save('허브 밖에서 변경한 내용 반영', 1300, book('바깥'));
		const { versions } = await (await start()).list('book');
		expect(versions.map(({ commit, kind, count }) => [commit, kind, count])).toEqual([
			[outside, 'other', 1], [merged, 'merge', 1], [e, 'save', 1], [made, 'create', 1]
		]);
	});

	it('남긴 쪽과 실행 권한만 다른 합치기도 맨 위에 있고 버린 쪽과 견준다', async () => {
		const { git, root, save, start } = await fixture();
		const book = (title: string) => ({ [file('book')]: deck('book', segment('a', title)) });
		const made = await save('덱 book 생성', 0, book('0'));
		await git('checkout', '-qb', 'paper');
		const e = await save('덱 book 저장', 1000, book('실험'));
		await git('checkout', '-q', 'main');
		const l = await save('덱 book 저장', 2000, book('라이브'));
		await git('checkout', '-q', 'paper');
		await git('merge', '-q', '-s', 'ours', '--no-commit', 'main');
		await chmod(join(root, file('book')), 0o755);
		const merged = await save('Merge live into experiment', 3000, {});
		await git('checkout', '-q', 'main');
		await dated(root, 3000, 'merge', '-q', '--ff-only', 'paper');
		const { versions } = await (await start()).list('book');
		expect(versions.map(({ commit }) => commit)).toEqual([merged, l, e, made]);
		expect(versions[0]).toMatchObject({ kind: 'merge', tag: tagOf(book('실험')[file('book')]), difference: { ...none, changed: ['a'] } });
	});

	it('허브 밖에서 만든 읽을 수 없는 판과 링크, 깨진 제목이 있어도 나머지를 준다', async () => {
		const { root, git, save, start } = await fixture();
		const made = await save('덱 book 생성', 0, { [file('book')]: deck('book', segment('a')) });
		const marked = await save('충돌 표시를 남김', 1000, { [file('book')]: '<<<<<<< ours\n' });
		await writeFile(join(root, file('book')), Buffer.from([0x7b, 0xff, 0x7d]));
		await writeFile(join(root, 'title'), Buffer.from([0xb5, 0xa6, 0x0a]));
		await git('add', '-A');
		const bytes = await dated(root, 2000, 'commit', '-qF', join(root, 'title'));
		await unlink(join(root, file('book')));
		await symlink('../../write-tests/a.json', join(root, file('book')));
		await git('add', '-A');
		const linked = await dated(root, 3000, 'commit', '-qm', '링크');
		await unlink(join(root, file('book')));
		// deck.json이 폴더이면 그 안의 파일을 덱의 판으로 내주지 않는다.
		const inside = file('book') + '/note.txt';
		const folder = [await save('폴더로 바꿈', 3100, { [inside]: '하나' }), await save('폴더 안을 고침', 3200, { [inside]: '둘' })];
		await rm(join(root, file('book')), { recursive: true });
		const fixed = await save('덱 book 저장', 4000, { [file('book')]: deck('book', segment('b')) });
		const { list, get } = await start();
		for (const commit of folder) expect((await get('book', { commit })).status).toBe(404);
		const { versions } = await list('book');
		expect(versions.map(({ commit, tag, kind, difference }) => [commit, tag !== '', kind, difference === null])).toEqual([
			[fixed, true, 'save', false], [folder[0], false, 'other', true], [linked, false, 'other', true], [bytes, true, 'other', true],
			[marked, true, 'other', true], [made, true, 'create', false]
		]);
		expect((await get('book', { commit: linked })).status).toBe(404);
		const raw = await get('book', { commit: bytes });
		expect(Buffer.from(await raw.arrayBuffer())).toEqual(await gitBytes(root, ['cat-file', 'blob', bytes + ':' + file('book')]));
	});

	it('Git 저장소가 아닌 내용 폴더의 이력은 비었다', async () => {
		const { dir, start } = await fixture();
		const plain = join(dir, 'plain');
		await mkdir(join(plain, 'decks/book'), { recursive: true });
		await writeFile(join(plain, file('book')), deck('book', segment('a')));
		const { list, get } = await start(plain);
		expect(await list('book')).toEqual({ versions: [], more: null });
		expect((await get('book', { commit: '1'.repeat(40) })).status).toBe(404);
	});

	it('긴 이력을 읽는 동안 저장이 기다리지 않는다', async () => {
		const { dir, git, save, start } = await fixture();
		const made = await save('덱 book 생성', 0, { [file('book')]: deck('book', segment('a')) });
		const { service, list } = await start();
		const bin = join(dir, 'bin');
		const path = process.env.PATH;
		await mkdir(bin);
		await writeFile(join(bin, 'git'), [
			'#!/bin/sh',
			`case " $* " in *" --simplify-merges "*) : > '${bin}/reading'; while [ ! -e '${bin}/go' ]; do sleep 0.05; done;; esac`,
			`PATH='${path}' exec git "$@"`, ''
		].join('\n'), { mode: 0o755 });
		vi.stubEnv('PATH', bin + ':' + path);
		const reading = list('book');
		await expect.poll(() => readFile(join(bin, 'reading')).then(() => true, () => false), { timeout: 10_000 }).toBe(true);
		const saved = await service.testResource(new Request(origin + '/api/hub/write-tests/a', {
			method: 'PUT', body: '{"title":"후"}', headers: { origin, 'content-type': 'application/json', 'if-match': tagOf('{"title":"전"}') }
		}), 'a');
		expect(saved.status).toBe(204);
		expect((await git('rev-parse', 'HEAD')).trim()).not.toBe(made);
		await writeFile(join(bin, 'go'), '');
		expect(commits(await reading)).toEqual([made]);
	});
});
