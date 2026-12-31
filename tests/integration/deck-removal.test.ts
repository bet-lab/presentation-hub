/** 덱 삭제와 되돌리기가 남기는 커밋과 폴더를 빌드한 허브와 실제 Git으로 대조한다. */
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { mkdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import type { Hub } from '../helpers/hub.ts';
import { article, book, experiment, fixture, format, interrupt, listen, original, path } from './deck-save-fixture.ts';
import { post } from './theme-fixture.ts';

const live = '/api/decks/';
const paper = '/api/w/paper/decks/';
const requestId = randomUUID();
const requestFile = 'decks/book/requests/' + requestId + '.json';
const tagOf = (text: string) => '"' + createHash('sha256').update(text).digest('hex') + '"';
const files = ['decks/book/NOTES.md', path, 'decks/book/notes/appendix.dat', requestFile];

/** 요청과 제작 기록, 실행 권한이 있는 첨부가 든 덱이다. */
async function stocked() {
	const repo = await fixture();
	const put = async (name: string, text: string) => {
		await mkdir(dirname(join(repo.root, name)), { recursive: true });
		await writeFile(join(repo.root, name), text);
	};
	await put('.gitignore', 'node_modules/\n.hub/\n.agents/skills/\n.claude/skills/\n.DS_Store\n*.local\n');
	await put('decks/book/NOTES.md', '# 제작 기록\r\n');
	await put(requestFile, format({
		id: requestId, at: '2026-12-22T00:00:00.000Z', text: '제목을 줄여 주세요.', target: { segment: 'a' }, status: 'open'
	}));
	await repo.git('add', '-A');
	await repo.git('commit', '-qm', '요청과 제작 기록');
	return { ...repo, put, initial: await repo.head() };
}

type Stocked = Awaited<ReturnType<typeof stocked>>;

/** Git을 거치지 않고 이름·모드·바이트와 링크 자체를 읽는다. */
function image(root: string): unknown {
	const stat = lstatSync(root, { throwIfNoEntry: false });
	if (!stat) return null;
	if (stat.isSymbolicLink()) return readlinkSync(root);
	if (!stat.isDirectory()) return [stat.mode, readFileSync(root).toString('base64')];
	return readdirSync(root).filter((name) => name !== '.git').sort().map((name) => [name, image(join(root, name))]);
}

function remove(hub: Hub, id: string, tag: string | null, base = live, headers: Record<string, string> = {}) {
	return fetch(hub.url + base + id, {
		method: 'DELETE', headers: { origin: hub.url, 'content-type': 'application/octet-stream', ...(tag && { 'if-match': tag }), ...headers }
	});
}

function create(hub: Hub, id: string, body: object, base = live) {
	return fetch(hub.url + base + id, {
		method: 'POST', body: JSON.stringify(body),
		headers: { origin: hub.url, 'content-type': 'application/json', 'if-none-match': '*' }
	});
}

const restore = (hub: Hub, id: string, undelete: unknown, base = live) => create(hub, id, { undelete }, base);

function save(hub: Hub, id: string, tag: string, deck: object, base = live) {
	return fetch(hub.url + base + id, {
		method: 'PUT', body: format(deck), headers: { origin: hub.url, 'content-type': 'application/json', 'if-match': tag }
	});
}

async function removed(hub: Hub, id: string, tag: string, base = live): Promise<string> {
	const response = await remove(hub, id, tag, base);
	const text = await response.text();
	expect(response.status, text + hub.output()).toBe(200);
	expect(response.headers.get('cache-control')).toBe('no-store');
	const body = JSON.parse(text);
	expect(body).toEqual({ commit: expect.stringMatching(/^[0-9a-f]{40}$/) });
	return body.commit;
}

async function ids(hub: Hub, route = '/decks.json') {
	const response = await fetch(hub.url + route);
	expect(response.status, hub.output()).toBe(200);
	return (await response.json()).decks.map(({ id }: { id: string }) => id);
}

describe('덱 삭제와 되돌리기', { timeout: 150_000 }, () => {
	it.each([['라이브', live], ['허브가 맡은 실험', paper]])('%s에서 폴더 전체를 한 커밋으로 지우고 바이트와 권한까지 되돌린다', async (_, base) => {
		const repo = await stocked();
		const tree = base === paper ? await experiment(repo.root) : null;
		const root = tree?.root ?? repo.root;
		const git = gitIn(root);
		const head = async () => (await git('rev-parse', 'HEAD')).trim();
		const hub = await repo.start();
		expect(await ids(hub)).toEqual(['article', 'book']);
		const start = await head();
		const folder = join(root, 'decks/book');
		const before = image(folder);
		const others = async () => (await git('ls-tree', '-r', 'HEAD')).split('\n').filter((line) => !line.includes('\tdecks/book/')).join('\n');
		const rest = await others();
		const entries = await git('ls-tree', '-r', 'HEAD', 'decks/book');
		const tag = (await fetch(hub.url + base + 'book', { method: 'HEAD' })).headers.get('etag');
		expect(tag).toBe(tagOf(original));
		if (tree) expect(await ids(hub, '/w/paper/decks.json')).toEqual(['article', 'book']);
		const events = await listen(hub, tree ? '/w/paper/events' : '/events');
		try {
			const commit = await removed(hub, 'book', tagOf(original), base);
			expect(await head()).toBe(commit);
			expect((await git('log', '--format=%s', start + '..HEAD')).trim()).toBe('덱 book 삭제');
			expect((await git('diff', '--name-status', start, 'HEAD')).trim().split('\n')).toEqual(files.map((file) => 'D\t' + file));
			expect(await others()).toBe(rest);
			expect(existsSync(folder)).toBe(false);
			expect(await git('status', '--porcelain')).toBe('');
			const absent = await fetch(hub.url + base + 'book');
			expect([absent.status, absent.headers.get('x-deck-missing')]).toEqual([404, '1']);
			expect((await save(hub, 'book', tagOf(original), book, base)).status).toBe(412);
			expect((await remove(hub, 'book', tagOf(original), base)).status).toBe(404);
			await expect.poll(() => events.count('requests'), { timeout: 30_000 }).toBeGreaterThan(0);
			await expect.poll(() => ids(hub, tree ? '/w/paper/decks.json' : '/decks.json'), { timeout: 30_000 }).toEqual(['article']);

			// 지운 뒤에 저장이 이어져도 그 커밋 하나만 되돌린다.
			let last = tagOf(format(article));
			for (const title of ['둘째 글', '셋째 글']) {
				const saved = await save(hub, 'article', last, { ...article, title }, base);
				expect(saved.status, hub.output()).toBe(204);
				last = saved.headers.get('etag') ?? '';
			}
			const [requests, decks] = [events.count('requests'), events.count('decks')];
			const response = await restore(hub, 'book', commit, base);
			expect(response.status, hub.output()).toBe(201);
			expect(response.headers.get('etag')).toBe(tag);
			expect((await git('log', '-1', '--format=%s')).trim()).toBe('덱 book 삭제 되돌리기');
			expect((await git('diff', '--name-status', 'HEAD^', 'HEAD')).trim().split('\n')).toEqual(files.map((file) => 'A\t' + file));
			expect(await git('ls-tree', '-r', 'HEAD', 'decks/book')).toBe(entries);
			expect(image(folder)).toEqual(before);
			expect(await (await fetch(hub.url + base + 'book')).text()).toBe(original);
			expect(await git('show', 'HEAD:decks/article/deck.json')).toContain('셋째 글');
			expect(await git('status', '--porcelain')).toBe('');
			await expect.poll(() => events.count('requests'), { timeout: 30_000 }).toBeGreaterThan(requests);
			await expect.poll(() => events.count('decks'), { timeout: 30_000 }).toBeGreaterThan(decks);
			const again = await restore(hub, 'book', commit, base);
			expect([again.status, await again.json()]).toEqual([412, { message: '같은 이름의 덱이 있어 되돌리지 못했습니다.' }]);
		} finally {
			await events.close();
		}
		if (tree) {
			expect(await repo.head()).toBe(repo.initial);
			expect(await ids(hub)).toEqual(['article', 'book']);
		}
	});

	it('조건과 출처, 폴더의 상태가 맞지 않으면 커밋·인덱스·폴더를 그대로 둔다', async () => {
		const repo = await stocked();
		const hub = await repo.start();
		expect(await ids(hub)).toEqual(['article', 'book']);
		const tag = tagOf(original);
		const state = () => ({ files: image(join(repo.root, 'decks')), index: readFileSync(join(repo.root, '.git/index')) });
		const expected = state();
		expect((await remove(hub, 'book', null)).status).toBe(428);
		for (const other of ['*', 'W/' + tag, tag + ', ' + tag]) expect((await remove(hub, 'book', other)).status, other).toBe(412);
		const old = await remove(hub, 'book', tagOf(format(book)));
		expect([old.status, await old.json()]).toEqual([412, { message: '그 사이 덱이 바뀌었습니다. 목록을 확인하고 다시 삭제해 주세요.' }]);
		expect((await remove(hub, 'book', tag, live, { origin: 'https://other.example' })).status).toBe(403);
		for (const id of ['none', 'book%2Fnotes', 'book%5Cnotes', '%2E%2E', 'Book', 'book---name']) {
			expect((await remove(hub, id, tag)).status, id).toBeGreaterThanOrEqual(400);
		}
		expect(state()).toEqual(expected);

		const at = (name: string) => join(repo.root, 'decks/book', name);
		const outside = join(repo.dir, 'outside');
		await mkdir(outside);
		await writeFile(join(outside, 'keep.txt'), '바깥 파일');
		const strangers: [string, string, () => Promise<unknown>][] = [
			['무시한 파일', 'notes/draft.local', () => writeFile(at('notes/draft.local'), '초안')],
			['빈 하위 폴더', 'empty', () => mkdir(at('empty'))],
			['무시한 링크', 'link.local', () => symlink(outside, at('link.local'))],
			['이름만 같은 폴더', '.DS_Store', () => mkdir(at('.DS_Store'))],
			['이름만 같은 링크', '.DS_Store', () => symlink(join(outside, 'keep.txt'), at('.DS_Store'))]
		];
		for (const [kind, name, make] of strangers) {
			await make();
			const present = state();
			const response = await remove(hub, 'book', tag);
			expect([response.status, await response.json()], kind + hub.output()).toEqual([
				409, { message: '덱 폴더에 허브가 모르는 파일이 있어 삭제하지 않았습니다: ' + name }
			]);
			expect(state(), kind).toEqual(present);
			await rm(at(name), { recursive: true });
		}
		// 이름은 어디서 만들었든 완성형 한글로 알린다.
		const draft = at('메모.local'.normalize('NFD'));
		await writeFile(draft, '초안');
		const named = await remove(hub, 'book', tag);
		expect([named.status, await named.json()]).toEqual([
			409, { message: '덱 폴더에 허브가 모르는 파일이 있어 삭제하지 않았습니다: ' + '메모.local'.normalize('NFC') }
		]);
		await rm(draft);
		// Git에 보이는 새 파일은 다른 저장처럼 외부 변경으로 멈춘다. 링크로 바뀐 덱 폴더도 지우지 않는다.
		await writeFile(at('memo.txt'), '커밋하지 않은 메모');
		const external = await remove(hub, 'book', tag);
		expect([external.status, await external.json()]).toEqual([409, { message: '허브 밖에서 바뀐 파일이나 중단 기록을 먼저 확인해 주세요.' }]);
		expect(readFileSync(at('memo.txt'), 'utf8')).toBe('커밋하지 않은 메모');
		await rm(at('memo.txt'));
		await rename(join(repo.root, 'decks/book'), join(outside, 'book'));
		await symlink(join(outside, 'book'), join(repo.root, 'decks/book'));
		expect((await remove(hub, 'book', tag)).status).toBeGreaterThanOrEqual(409);
		expect(readFileSync(join(outside, 'book/deck.json'), 'utf8')).toBe(original);
		await rm(join(repo.root, 'decks/book'));
		await rename(join(outside, 'book'), join(repo.root, 'decks/book'));
		expect(state().files).toEqual(expected.files);
		expect(await repo.head()).toBe(repo.initial);

		// Finder가 남긴 파일은 덱의 내용이 아니다. 하위 폴더의 것까지 함께 지운다.
		await writeFile(at('.DS_Store'), 'Finder');
		await writeFile(at('notes/.DS_Store'), 'Finder');
		const commit = await removed(hub, 'book', tag);
		expect(existsSync(join(repo.root, 'decks/book'))).toBe(false);
		expect((await restore(hub, 'book', commit)).status, hub.output()).toBe(201);
		expect(state().files).toEqual(expected.files);
		expect(readFileSync(join(outside, 'keep.txt'), 'utf8')).toBe('바깥 파일');
	});

	it.each([
		['링크', async ({ root, git }: Stocked) => {
			await symlink('NOTES.md', join(root, 'decks/book/linked'));
			await git('add', 'decks/book/linked');
		}],
		['하위 모듈', async ({ root, git, initial }: Stocked) => {
			await mkdir(join(root, 'decks/book/module'));
			await git('update-index', '--add', '--cacheinfo', '160000,' + initial + ',decks/book/module');
		}]
	])('일반 파일이 아닌 항목(%s)을 덱 폴더에 커밋했으면 읽기만 허용하고 지우지 않는다', async (_, add) => {
		const repo = await stocked();
		await add(repo);
		await repo.git('commit', '-qm', '일반 파일이 아닌 항목');
		const head = await repo.head();
		const hub = await repo.start();
		const state = () => ({ files: image(join(repo.root, 'decks')), index: readFileSync(join(repo.root, '.git/index')) });
		const expected = state();
		const response = await remove(hub, 'book', tagOf(original));
		expect([response.status, await response.json()], hub.output()).toEqual([
			403, { message: expect.stringContaining('읽기만 허용합니다. 링크·서브모듈') }
		]);
		expect(state()).toEqual(expected);
		expect(await repo.head()).toBe(head);
	});

	it.each([['라이브', live, '/decks.json'], ['실험', paper, '/w/paper/decks.json']])('%s에서 목록이 실은 태그 뒤에 저장된 판은 지우지 않는다', async (_, base, route) => {
		const repo = await stocked();
		const root = base === paper ? (await experiment(repo.root)).root : repo.root;
		const hub = await repo.start();
		const listed = async () => {
			const { decks } = await (await fetch(hub.url + route)).json();
			return decks.find(({ id }: { id: string }) => id === 'book').tag;
		};
		const etag = async () => (await fetch(hub.url + base + 'book')).headers.get('etag');
		const tag = await listed();
		expect(tag).toBe(tagOf(original));
		expect(tag).toBe(await etag());
		const edited = { ...book, title: '고친 책' };
		const saving = save(hub, 'book', tag, edited, base);
		// 저장이 쓰기 차례를 잡으면 같은 덱을 읽는 요청이 기다린다.
		await expect.poll(() => Promise.race([etag().then(() => '읽음'), pause(300, '기다림')]), { timeout: 60_000, interval: 20 }).toBe('기다림');
		const during = await remove(hub, 'book', tag, base);
		expect((await saving).status, hub.output()).toBe(204);
		const after = await remove(hub, 'book', tag, base);
		for (const response of [during, after]) {
			expect([response.status, await response.json()]).toEqual([412, { message: '그 사이 덱이 바뀌었습니다. 목록을 확인하고 다시 삭제해 주세요.' }]);
		}
		expect(await gitIn(root)('show', 'HEAD:' + path)).toBe(format(edited));
		expect(readFileSync(join(root, path), 'utf8')).toBe(format(edited));
		expect(await listed()).toBe(tagOf(format(edited)));
		expect(await etag()).toBe(tagOf(format(edited)));
	});

	it('한글 이름을 풀어 적은 파일과 폴더를 커밋한 덱도 지우고 되돌린다', async () => {
		const repo = await fixture();
		const name = '첨부 자료/그림 설명.txt'.normalize('NFD');
		const file = join(repo.root, 'decks/book', name);
		await mkdir(dirname(file));
		await writeFile(file, '설명');
		await repo.git('add', '-A');
		await repo.git('commit', '-qm', '한글 이름의 첨부');
		// macOS의 Git은 이름을 완성형으로 바꾸어 커밋하고 Linux의 Git은 그대로 커밋한다.
		const entries = await repo.git('ls-tree', '-r', '-z', 'HEAD', 'decks/book');
		const hub = await repo.start();
		expect(await ids(hub)).toEqual(['article', 'book']);
		const commit = await removed(hub, 'book', tagOf(original));
		expect(existsSync(join(repo.root, 'decks/book'))).toBe(false);
		expect((await restore(hub, 'book', commit)).status, hub.output()).toBe(201);
		expect(await repo.git('ls-tree', '-r', '-z', 'HEAD', 'decks/book')).toBe(entries);
		expect(readFileSync(file, 'utf8')).toBe('설명');
		expect(await repo.git('status', '--porcelain')).toBe('');
	});

	it('이 덱을 지운 커밋이 아니거나 같은 이름의 덱이 있으면 되돌리지 않는다', async () => {
		const repo = await stocked();
		const { git, head, put } = repo;
		const revive = async (name = 'decks/book') => {
			await git('checkout', '-q', repo.initial, '--', name);
			await git('commit', '-qm', '되살림');
		};
		// 이력에 이 덱을 지운 커밋처럼 보이는 것들을 먼저 만든다.
		await git('rm', '-qr', 'decks/book');
		await put('README.md', '다른 파일도 바꿨다\n');
		await git('add', '-A');
		await git('commit', '-qm', '삭제와 다른 변경');
		const mixed = await head();
		await revive();
		await git('rm', '-q', path);
		await git('commit', '-qm', '덱 파일만 삭제');
		const partial = await head();
		await revive(path);
		await git('checkout', '-qb', 'side');
		await git('rm', '-qr', 'decks/book');
		await git('commit', '-qm', '다른 브랜치의 삭제');
		const side = await head();
		await git('checkout', '-q', 'main');
		await put('README.md', '갈라진 라이브\n');
		await git('commit', '-qam', '갈라짐');
		await git('merge', '-q', '--no-ff', '-m', '합치기', 'side');
		const merge = await head();
		await revive();
		await git('checkout', '-qb', 'apart');
		await git('rm', '-qr', 'decks/book');
		await git('commit', '-qm', '합치지 않은 삭제');
		const apart = await head();
		await git('checkout', '-q', 'main');
		const hub = await repo.start();
		expect(await ids(hub)).toEqual(['article', 'book']);
		const saved = await save(hub, 'article', tagOf(format(article)), { ...article, title: '저장' });
		expect(saved.status, hub.output()).toBe(204);
		const store = await head();
		const other = await removed(hub, 'article', saved.headers.get('etag') ?? '');
		const commit = await removed(hub, 'book', tagOf(original));
		const blob = (await git('rev-parse', store + ':' + path)).trim();
		const root = (await git('rev-list', '--max-parents=0', 'HEAD')).trim();
		const refused = [
			mixed, partial, merge, apart, store, other, repo.initial, blob, root,
			'0'.repeat(40), 'f'.repeat(40), commit.slice(0, 12), commit.toUpperCase(), 'HEAD', commit + '^', '--all', '', null, 3
		];
		const start = await head();
		for (const [i, value] of refused.entries()) {
			expect((await restore(hub, 'book', value)).status, i + ' ' + value + hub.output()).toBe(400);
		}
		expect((await create(hub, 'book', { undelete: commit, from: 'book' })).status).toBe(400);
		expect(await head()).toBe(start);
		expect(existsSync(join(repo.root, 'decks/book'))).toBe(false);
		// 다른 브랜치에서 지운 커밋도 지금 이력에 합쳐졌으면 이 덱을 지운 커밋이다.
		expect((await restore(hub, 'book', side)).status, hub.output()).toBe(201);
		const second = await removed(hub, 'book', tagOf(original));
		expect((await create(hub, 'book', { deck: { ...book, title: '새 책' } })).status, hub.output()).toBe(201);
		const response = await restore(hub, 'book', second);
		expect([response.status, await response.json()]).toEqual([412, { message: '같은 이름의 덱이 있어 되돌리지 못했습니다.' }]);
		expect(JSON.parse(await (await fetch(hub.url + live + 'book')).text())).toMatchObject({ title: '새 책' });
		expect(await git('status', '--porcelain')).toBe('');
	});

	it('새로고침한 화면이나 다른 기기는 저장소에서 읽은 목록으로 노트와 버전까지 되찾고, 둘이 함께 눌러도 한 번만 되돌린다', async () => {
		const repo = await stocked();
		await experiment(repo.root);
		const { id, ...look } = book.segments[0];
		const rich = { ...book, title: '노트가 있는 책', segments: [{
			id, ...look, notes: '여기서 잠깐 쉰다.',
			takes: [{ id, name: '지금', use: true }, { id: 'former', name: '앞 모습', ...look, notes: '앞 모습의 노트' }]
		}] };
		const hub = await repo.start();
		expect(await ids(hub)).toEqual(['article', 'book']);
		const saved = await save(hub, 'book', tagOf(original), rich);
		expect(saved.status, await saved.text() + hub.output()).toBe(204);
		const before = image(join(repo.root, 'decks/book'));
		const listed = async (route = '/api/removed-decks') => {
			const response = await fetch(hub.url + route);
			expect([response.status, response.headers.get('cache-control')], hub.output()).toEqual([200, 'no-store']);
			return response.json();
		};
		expect(await listed()).toEqual({ decks: [], since: null, shallow: false });
		const commit = await removed(hub, 'book', saved.headers.get('etag') ?? '');
		const found = await listed();
		expect(found).toEqual({ decks: [{ id: 'book', title: '노트가 있는 책', at: expect.any(Number), by: null, commit, why: null }], since: null, shallow: false });
		expect(JSON.stringify(found)).not.toContain(repo.dir);
		expect(await listed('/api/w/paper/removed-decks')).toEqual({ decks: [], since: null, shallow: false });

		const start = await repo.head();
		const answers = await Promise.all([1, 2].map(() => restore(hub, 'book', found.decks[0].commit)));
		const refused = answers.find(({ status }) => status === 412);
		expect(answers.map(({ status }) => status).sort(), hub.output()).toEqual([201, 412]);
		expect(await refused?.json()).toEqual({ message: '같은 이름의 덱이 있어 되돌리지 못했습니다.' });
		expect((await repo.git('rev-list', '--count', start + '..HEAD')).trim()).toBe('1');
		expect(image(join(repo.root, 'decks/book'))).toEqual(before);
		expect(await listed()).toEqual({ decks: [], since: null, shallow: false });
	});

	it('실험에서 지운 덱이 라이브에도 반영되면 낡은 목록의 복원은 거절하고, 지운 직후의 되돌리기는 그대로 받는다', async () => {
		const repo = await stocked();
		const tree = await experiment(repo.root);
		const hub = await repo.start();
		expect(await ids(hub)).toEqual(['article', 'book']);
		const commit = await removed(hub, 'book', tagOf(original), paper);
		const listed = async () => (await (await fetch(hub.url + '/api/w/paper/removed-decks')).json()).decks;
		expect(await listed()).toMatchObject([{ id: 'book', commit, why: null }]);
		await repo.git('merge', '-q', '--ff-only', 'paper');
		expect(await listed()).toEqual([]);

		const stale = await create(hub, 'book', { undelete: commit, latest: true }, paper);
		expect([stale.status, await stale.json()], hub.output()).toEqual([409, expect.objectContaining({ changed: true })]);
		expect(image(join(tree.root, 'decks/book'))).toBeNull();
		// 라이브의 목록에서는 그 삭제를 되찾는다.
		expect((await create(hub, 'book', { undelete: commit, latest: true })).status, hub.output()).toBe(201);
		expect((await restore(hub, 'book', commit, paper)).status, hub.output()).toBe(201);
	});

	it('실험의 이력은 라이브와 나누고, 파일 편집자가 맡은 실험과 읽기 전용은 403이다', async () => {
		const repo = await stocked();
		const tree = await experiment(repo.root);
		const hub = await repo.start();
		expect(await ids(hub)).toEqual(['article', 'book']);
		const tag = tagOf(original);
		const commit = await removed(hub, 'book', tag);
		const own = await removed(hub, 'book', tag, paper);
		expect((await restore(hub, 'book', commit, paper)).status, hub.output()).toBe(400);
		expect((await restore(hub, 'book', own)).status, hub.output()).toBe(400);
		expect((await restore(hub, 'book', own, paper)).status, hub.output()).toBe(201);
		const handoff = await post(hub, 'experiment', { action: 'try', name: 'paper' });
		expect(await handoff.json()).toMatchObject({ owner: 'files' });
		const files = image(join(tree.root, 'decks'));
		expect((await remove(hub, 'book', tag, paper)).status).toBe(403);
		expect((await restore(hub, 'other', own, paper)).status).toBe(403);
		expect(image(join(tree.root, 'decks'))).toEqual(files);
		await repo.git('worktree', 'add', '-qb', 'personal', join(repo.dir, 'live.workspaces/personal'), repo.initial);
		await expect.poll(async () => (await remove(hub, 'book', tag, '/api/w/personal/decks/')).status, { timeout: 30_000 }).toBe(403);
	});
});

describe('끊긴 삭제', { timeout: 150_000 }, () => {
	const loader = ['--import', join(HUB, 'tests/helpers/write-interrupt.ts')];
	const renamed = (name: string) => ({ PH_INTERRUPT_AFTER_RENAME: name });
	const gone = (name: string) => ({ PH_INTERRUPT_AFTER_REMOVE: name });
	const broken = (repo: Awaited<ReturnType<typeof stocked>>, step: 'before' | 'after' | null, env: object) =>
		repo.start(step ? interrupt(step, 'main') : loader,
			Object.fromEntries(Object.entries(env).map(([key, name]) => [key, join(repo.root, name)])));

	/** 다시 켠 허브가 스스로 마친 결과를 보고, 다음 저장까지 되는지 확인한다. */
	async function settled(repo: Awaited<ReturnType<typeof stocked>>, expected: unknown) {
		const hub = await repo.start();
		await expect.poll(() => existsSync(join(repo.root, '.git/hub-write.json')), { timeout: 30_000 }).toBe(false);
		expect(await ids(hub)).toEqual(expected ? ['article', 'book'] : ['article']);
		expect(image(join(repo.root, 'decks/book'))).toEqual(expected);
		expect((await fetch(hub.url + live + 'book')).status).toBe(expected ? 200 : 404);
		expect(await repo.git('status', '--porcelain')).toBe('');
		expect(existsSync(join(repo.root, '.git/hub-restore'))).toBe(false);
		const saved = await save(hub, 'article', tagOf(format(article)), { ...article, title: '이어서 저장' });
		expect(saved.status, hub.output()).toBe(204);
		return hub;
	}

	it.each([
		['브랜치를 옮기기 직전', 'before', {}, true],
		['브랜치를 옮긴 직후', 'after', {}, false],
		['첫 파일을 치운 직후', null, renamed('.git/hub-restore/old-0'), false],
		['마지막 파일을 치운 직후', null, renamed('.git/hub-restore/old-3'), false],
		['인덱스를 바꾼 직후', null, renamed('.git/index'), false],
		['Finder 파일을 지운 직후', null, gone('decks/book/.DS_Store'), false],
		['하위 폴더를 지운 직후', null, gone('decks/book/notes'), false],
		['덱 폴더를 지운 직후', null, gone('decks/book'), false]
	] as const)('%s 서버가 끝나도 다시 켜면 덱이 온전히 있거나 온전히 없다', async (_, step, env, present) => {
		const repo = await stocked();
		const folder = join(repo.root, 'decks/book');
		const before = image(folder);
		await writeFile(join(folder, '.DS_Store'), 'Finder');
		await writeFile(join(folder, 'notes/.DS_Store'), 'Finder');
		const full = image(folder);
		const hub = await broken(repo, step, env);
		expect(await ids(hub)).toEqual(['article', 'book']);
		await expect(remove(hub, 'book', tagOf(original)), hub.output()).rejects.toThrow();
		const commit = JSON.parse(readFileSync(join(repo.root, '.git/hub-write.json'), 'utf8')).to;
		expect(await repo.head()).toBe(present ? repo.initial : commit);
		if (present) {
			await settled(repo, full);
			return;
		}
		// 꺼진 동안 Finder가 폴더를 다시 열어도 복구가 멈추지 않는다.
		if (existsSync(folder)) await writeFile(join(folder, '.DS_Store'), 'Finder');
		const restarted = await settled(repo, null);
		expect((await restore(restarted, 'book', commit)).status, restarted.output()).toBe(201);
		expect(image(folder)).toEqual(before);
	});

	it.each([
		['브랜치를 옮기기 직전', 'before', {}, false],
		['브랜치를 옮긴 직후', 'after', {}, true],
		['둘째 파일을 놓은 직후', null, gone('.git/hub-restore/new-1'), true]
	] as const)('되돌리기도 %s 서버가 끝나면 같은 규칙으로 마친다', async (_, step, env, present) => {
		const repo = await stocked();
		const before = image(join(repo.root, 'decks/book'));
		await repo.git('rm', '-qr', 'decks/book');
		await repo.git('commit', '-qm', '덱 book 삭제');
		const commit = await repo.head();
		const hub = await broken(repo, step, env);
		expect(await ids(hub)).toEqual(['article']);
		await expect(restore(hub, 'book', commit), hub.output()).rejects.toThrow();
		await settled(repo, present ? before : null);
	});
});
