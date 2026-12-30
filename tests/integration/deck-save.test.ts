/** 빌드한 허브가 받은 HTTP 요청과 실제 Git의 원문·커밋·인덱스를 대조한다. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, vi } from 'vitest';
import { createWriteService } from '../../src/slices/content-landing/index.server.ts';
import type { DeckListJson } from '../../src/slices/deck-catalog/index.server.ts';
import { deckSaveApi } from '../../src/slices/deck-editing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { builderBarrier } from '../helpers/builder-barrier.ts';
import { gitIn } from '../helpers/content-repo.ts';
import type { Hub } from '../helpers/hub.ts';
import { article, binary, book, experiment, fixture, format, interrupt, original, path } from './deck-save-fixture.ts';
import { post } from './theme-fixture.ts';

const api = '/api/decks/';
const tagOf = (text: string) => '"' + createHash('sha256').update(text).digest('hex') + '"';
async function get(hub: Hub, route = api + 'book') {
	const response = await fetch(hub.url + route);
	const text = await response.text();
	expect(response.status, route + text.slice(0, 200) + hub.output()).toBe(200);
	const tag = response.headers.get('etag');
	expect(tag).toBe(tagOf(text));
	expect(response.headers.get('cache-control')).toBe('no-store');
	return { text, tag: tagOf(text), writable: response.headers.get('x-deck-writable') };
}

async function list(hub: Hub, route = '/decks.json') {
	const response = await fetch(hub.url + route);
	expect(response.status, hub.output()).toBe(200);
	const index: DeckListJson = await response.json();
	expect(index.unreadable).toEqual([]);
	return index.decks.map(({ id, title, segmentCount }) => [id, title, segmentCount]);
}

function save(hub: Hub, route: string, tag: string | null, deck: object | string, headers: Record<string, string> = {}) {
	return fetch(hub.url + route, {
		method: 'PUT', body: typeof deck === 'string' ? deck : format(deck),
		headers: { origin: hub.url, 'content-type': 'application/json', ...(tag && { 'if-match': tag }), ...headers }
	});
}

function create(hub: Hub, id: string, body: object, tag: string | null = '*', base = api) {
	return fetch(hub.url + base + id, {
		method: 'POST', body: JSON.stringify(body),
		headers: { origin: hub.url, 'content-type': 'application/json', ...(tag && { 'if-none-match': tag }) }
	});
}

it('커밋의 원문 바이트와 태그를 주고 조건·주소·본문·덱 검사에 실패하면 같은 판을 지킨다', async () => {
	const repo = await fixture();
	const hub = await repo.start();
	const route = api + 'book';
	const current = await get(hub);
	expect(current).toEqual({ text: original, tag: tagOf(original), writable: '1' });
	const tag = current.tag;
	expect((await fetch(hub.url + route, { method: 'HEAD' })).headers.get('etag')).toBe(tag);
	for (const id of ['none', 'book%2Fdeck.json', 'book%5Cfile', 'book---name']) {
		expect((await fetch(hub.url + api + id)).status).toBe(404);
	}
	expect((await save(hub, route, null, book)).status).toBe(428);
	for (const other of ['*', 'W/' + tag, tag + ', ' + tag, tagOf(format(book))]) {
		expect((await save(hub, route, other, book)).status).toBe(412);
	}
	expect((await save(hub, route, tag, book, { origin: 'https://other.example' })).status).toBe(403);
	// adapter-node가 로컬 요청을 HTTPS로 구성한다. 폼은 SvelteKit이 먼저 거절하고 그 밖의 형식은 저장 API가 거절한다.
	expect((await save(hub, route, tag, book, { 'content-type': 'text/plain' })).status).toBe(403);
	expect((await save(hub, route, tag, book, { 'content-type': 'application/octet-stream' })).status).toBe(415);
	for (const operations of ['unknown', 'setDeck, remove', 'move,'.repeat(409) + 'move']) {
		expect((await save(hub, route, tag, book, { 'x-deck-operations': operations })).status).toBe(400);
	}
	expect((await save(hub, route, tag, ' '.repeat(512 * 1024) + '{}')).status).toBe(413);
	expect((await save(hub, route, tag, book, { 'if-none-match': '*' })).status).toBe(412);
	expect((await save(hub, route, tag, original.replace('"w":1280', '"w":2,"w":1280'))).status).toBe(400);
	expect((await save(hub, route, tag, article)).status).toBe(422);
	const bad = await save(hub, route, tag, { ...book, segments: [{ ...book.segments[0], props: { title: 4 } }] });
	expect(bad.status).toBe(422);
	expect((await bad.json()).issues).toContainEqual(expect.objectContaining({ path: '/segments/0/props/title' }));
	expect((await save(hub, route, tag, { ...book, segments: [...book.segments, ...book.segments] })).status).toBe(422);
	expect((await save(hub, route, tag, { ...book, theme: 'missing' })).status).toBe(422);
	expect(await repo.head()).toBe(repo.initial);
	expect(await get(hub)).toEqual(current);
}, 120_000);

it('다른 덱만 바뀌면 그 위에 저장한다. 같은 태그는 한 번 쓰고 응답을 잃어도 바이트로 판별한다', async () => {
	const { start, git, initial } = await fixture();
	const hub = await start();
	const before = await get(hub);
	const other = await get(hub, api + 'article');
	expect((await save(hub, api + 'article', other.tag, { ...article, title: '다른 글' })).status, hub.output()).toBe(204);
	const unknown = { ...book.segments[0], id: 'lost', scene: 'missing', props: { keep: [3, 2, 1] } };
	const next = { ...book, title: '다음 판', segments: [...book.segments, unknown] };
	const sent = format(next);
	const route = api + 'book';
	const batch = { 'x-deck-operations': 'move,setNotes,move,undo,redo' };
	const results = await Promise.all([save(hub, route, before.tag, next, batch), save(hub, route, before.tag, next, batch)]);
	expect(results.map((response) => response.status).sort(), hub.output()).toEqual([204, 412]);
	expect(results.find((response) => response.ok)?.headers.get('etag')).toBe(tagOf(sent));
	const latest = await get(hub);
	expect(latest.text).toBe(sent);
	expect(await list(hub)).toEqual([['article', '다른 글', 1], ['book', '다음 판', 2]]);
	expect((await save(hub, route, before.tag, next)).status).toBe(412);
	expect((await save(hub, route, latest.tag, next)).status).toBe(204);
	expect((await git('log', '-1', '--format=%s')).trim()).toBe('덱 book 저장 (move ×2, setNotes, undo, redo)');
	expect((await git('rev-list', '--count', initial + '..HEAD')).trim()).toBe('2');
	expect(await git('show', 'HEAD:decks/article/deck.json')).toContain('다른 글');
	expect(await git('show', 'HEAD:' + path)).toBe(sent);
	expect(await git('status', '--porcelain')).toBe('');
}, 120_000);

/** 같은 id가 있다는 답은 원본이 바뀌었다는 412와 글이 다르다 */
const taken = { message: '같은 id의 덱이 이미 있습니다. 다른 id를 적어 주세요.' };

it('빈 덱 생성과 복제는 새 폴더만 쓰고 중첩 파일의 실행 비트·바이트와 원본을 보존한다', async () => {
	const { root, start, git, initial } = await fixture();
	const hub = await start();
	const from = { from: 'book', etag: (await get(hub)).tag };
	const deck = { ...book, id: 'blank', segments: [] };
	expect((await create(hub, 'blank', { deck }, null)).status).toBe(428);
	expect((await create(hub, 'blank', { deck }, from.etag)).status).toBe(412);
	expect((await create(hub, 'other', { deck })).status).toBe(422);
	expect((await create(hub, 'other', { ...from, from: '../book' })).status).toBe(400);
	const changed = await create(hub, 'other', { ...from, etag: tagOf(format(book)) });
	expect([changed.status, await changed.json()]).toEqual([412, { message: '내용이 바뀌었습니다. 최신 내용을 다시 확인해 주세요.' }]);
	const first = await create(hub, 'blank', { deck });
	expect(first.status, hub.output()).toBe(201);
	expect(first.headers.get('etag')).toBe(tagOf(format(deck)));
	expect((await get(hub, api + 'blank')).text).toBe(format(deck));
	const copies = await Promise.all([create(hub, 'copy', from), create(hub, 'copy', from)]);
	expect(copies.map((response) => response.status).sort(), hub.output()).toEqual([201, 412]);
	expect(await copies.find((response) => !response.ok)?.json()).toEqual(taken);
	const copy = await get(hub, api + 'copy');
	expect(copies.find((response) => response.ok)?.headers.get('etag')).toBe(copy.tag);
	expect(JSON.parse(copy.text)).toEqual({ ...book, id: 'copy', title: '책 사본', derivedFrom: 'book' });
	expect((await get(hub)).text).toBe(original);
	expect(await list(hub)).toEqual([['article', '책', 1], ['blank', '책', 0], ['book', '책', 1], ['copy', '책 사본', 1]]);
	// 제목을 정해 보내면 「사본」을 붙이지 않는다. 비었거나 글이 아닌 제목이면 아무것도 만들지 않는다.
	expect((await create(hub, 'autumn', { ...from, title: ' ' })).status).toBe(422);
	expect((await create(hub, 'autumn', { ...from, title: 7 })).status).toBe(400);
	expect((await create(hub, 'autumn', { ...from, theme: 'default' })).status).toBe(400);
	expect((await create(hub, 'autumn', { ...from, etag: tagOf(format(book)), title: '가을' })).status).toBe(412);
	expect((await fetch(hub.url + api + 'autumn')).status).toBe(404);
	const named = await create(hub, 'autumn', { ...from, title: '가을 학기' });
	expect(named.status, hub.output()).toBe(201);
	expect(JSON.parse((await get(hub, api + 'autumn')).text)).toEqual({ ...book, id: 'autumn', title: '가을 학기', derivedFrom: 'book' });
	expect(await readFile(join(root, 'decks/autumn/notes/appendix.dat'))).toEqual(binary);
	await mkdir(join(root, 'decks/other'));
	const folder = await create(hub, 'other', from);
	expect([folder.status, await folder.json()]).toEqual([412, taken]);
	expect(await readFile(join(root, 'decks/copy/notes/appendix.dat'))).toEqual(binary);
	expect(await git('ls-tree', 'HEAD', 'decks/copy/notes/appendix.dat')).toMatch(/^100755 blob /);
	expect((await git('rev-list', '--count', initial + '..HEAD')).trim()).toBe('3');
	expect((await git('diff', '--name-only', initial, 'HEAD')).trim().split('\n')).toEqual([
		'decks/autumn/deck.json', 'decks/autumn/notes/appendix.dat', 'decks/blank/deck.json', 'decks/copy/deck.json', 'decks/copy/notes/appendix.dat'
	]);
	expect(await git('status', '--porcelain')).toBe('');
}, 120_000);

it('기본 예제·허브 자체·허브 연결 워크트리에서 원문만 읽고 저장과 복제를 모두 거절한다', async () => {
	const repo = await fixture();
	const linked = join(repo.dir, 'linked');
	await repo.git('worktree', 'add', '-qb', 'other', linked);
	const example = join(repo.root, 'examples/content');
	await mkdir(join(example, 'decks/book'), { recursive: true });
	await writeFile(join(example, path), original);
	const before = await repo.git('status', '--porcelain');
	const origin = 'https://hub.example';
	const unreachable = vi.fn(async () => { throw new Error('읽기 전용에서 저장 검사를 시작했습니다.'); });
	for (const contentRoot of [example, repo.root, linked]) {
		const service = createWriteService({ hubRoot: repo.root, contentRoot }, {
			readCheckout, validate: unreachable,
			decks: { ...deckSaveApi(unreachable, unreachable), workspaceChanged: unreachable, workspaceSaved: unreachable }
		}, { testResources: false });
		repo.close.push(service.close);
		const request = (id: string, init?: RequestInit) => service.decks(new Request(origin + api + id, init), { id });
		const opened = await request('book');
		expect(opened.status).toBe(200);
		expect(opened.headers.get('x-deck-writable')).toBe('0');
		expect(opened.headers.get('etag')).toBe(tagOf(original));
		expect(await opened.text()).toBe(original);
		const headers = { origin, 'content-type': 'application/json' };
		expect((await request('book', {
			method: 'PUT', headers: { ...headers, 'if-match': tagOf(original) }, body: format(book)
		})).status).toBe(403);
		expect((await request('copy', {
			method: 'POST', headers: { ...headers, 'if-none-match': '*' }, body: JSON.stringify({ from: 'book', etag: tagOf(original) })
		})).status).toBe(403);
		expect(await readFile(join(contentRoot, path), 'utf8')).toBe(original);
		expect(existsSync(join(contentRoot, 'decks/copy'))).toBe(false);
	}
	expect(unreachable).not.toHaveBeenCalled();
	expect(await repo.head()).toBe(repo.initial);
	expect((await gitIn(linked)('rev-parse', 'HEAD')).trim()).toBe(repo.initial);
	expect(await repo.git('status', '--porcelain')).toBe(before);
	expect(existsSync(join(repo.root, '.git/hooks/pre-commit'))).toBe(false);
}, 120_000);

async function blockedBuilder(repo: Awaited<ReturnType<typeof fixture>>) {
	const barrier = await builderBarrier();
	repo.close.push(barrier.cleanup);
	const loader = fileURLToPath(new URL('../helpers/swap-builder.ts', import.meta.url));
	const hub = await repo.start(['--import', loader], { PH_TEST_BUILDER: barrier.builderJs });
	repo.close.push(barrier.open);
	expect((await fetch(hub.url + '/decks.json')).status, hub.output()).toBe(200);
	return { hub, barrier };
}

it('새 덱 후보 검사 중에 생긴 빈 폴더도 선점하지 않는다', async () => {
	const repo = await fixture();
	const { hub, barrier } = await blockedBuilder(repo);
	const builds = await barrier.starts();
	await barrier.hold();
	const pending = create(hub, 'copy', { from: 'book', etag: tagOf(original) });
	await barrier.started(builds + 1);
	const target = join(repo.root, 'decks/copy');
	await mkdir(target);
	await barrier.open();
	const refused = await pending;
	expect(refused.status, hub.output()).toBe(412);
	expect(await refused.json()).toEqual(taken);
	expect(existsSync(target)).toBe(true);
	expect(existsSync(join(target, 'deck.json'))).toBe(false);
	expect(await repo.head()).toBe(repo.initial);
	expect(await repo.git('status', '--porcelain')).toBe('');
}, 120_000);

it.each(['저장', '반영'])('%s이 먼저 검사를 시작해도 저장한 커밋 위에서 합치고 겹치는 편집은 보존한다', async (first) => {
	const repo = await fixture();
	const draft = join(repo.dir, 'draft');
	await repo.git('worktree', 'add', '-qb', 'draft', draft);
	const target = first === '저장' ? 'decks/article/deck.json' : path;
	await writeFile(join(draft, target), format({ ...(first === '저장' ? article : book), title: '실험' }));
	const branch = gitIn(draft);
	await branch('add', target);
	await branch('commit', '-qm', '실험');
	const theirs = (await branch('rev-parse', 'HEAD')).trim();
	const { hub, barrier } = await blockedBuilder(repo);
	const old = await get(hub);
	const external = await get(hub, '/api/w/draft/decks/book');
	expect(external.writable).toBe('0');
	expect((await save(hub, '/api/w/draft/decks/book', external.tag, book)).status).toBe(403);
	const builds = await barrier.starts();
	await barrier.hold();
	const put = () => save(hub, api + 'book', old.tag, { ...book, title: '편집기' });
	const land = () => post(hub, 'land', { branch: 'draft' });
	const early = first === '저장' ? put() : land();
	await barrier.started(builds + 1);
	if (first === '저장') {
		const late = land();
		await barrier.open();
		expect((await early).status, hub.output()).toBe(204);
		expect((await late).status, hub.output()).toBe(200);
		expect((await repo.git('rev-parse', 'HEAD^2')).trim()).toBe(theirs);
		expect(await repo.git('show', 'HEAD^1:' + path)).toContain('편집기');
		expect((await get(hub, api + 'article')).text).toContain('실험');
		expect((await get(hub)).text).toContain('편집기');
	} else {
		const late = put();
		await barrier.started(builds + 2);
		await barrier.release(builds + 2);
		expect((await late).status, hub.output()).toBe(204);
		const saved = await repo.head();
		await barrier.open();
		expect((await early).status, hub.output()).toBe(409);
		expect(await repo.head()).toBe(saved);
		expect((await get(hub)).text).toContain('편집기');
		expect((await branch('rev-parse', 'HEAD')).trim()).toBe(theirs);
		expect(await branch('show', 'HEAD:' + path)).toContain('실험');
		expect((await put()).status).toBe(412);
	}
	expect(await repo.git('status', '--porcelain')).toBe('');
}, 120_000);

it('허브 소유 실험의 저장을 마친 뒤 파일 편집권을 인계하고 이전 편집기의 늦은 저장을 거절한다', async () => {
	const repo = await fixture();
	const tree = await experiment(repo.root);
	const hub = await repo.start();
	expect((await fetch(hub.url + '/decks.json')).status, hub.output()).toBe(200);
	const base = '/api/w/paper/decks/';
	const route = base + 'book';
	const current = await get(hub, route);
	expect(current.writable).toBe('1');
	for (const record of ['hub-media-add.json', 'hub-catchup.json']) {
		const file = join(tree.gitDir, record);
		await writeFile(file, '중단', { flag: 'wx' });
		expect((await fetch(hub.url + route)).status).toBe(503);
		expect((await save(hub, route, current.tag, book)).status).toBe(409);
		expect(await readFile(file, 'utf8')).toBe('중단');
		await unlink(file);
	}
	const from = { from: 'book', etag: current.tag };
	expect((await create(hub, 'copy', from, '*', base)).status, hub.output()).toBe(201);
	expect(JSON.parse((await get(hub, base + 'copy')).text)).toEqual({ ...book, id: 'copy', title: '책 사본', derivedFrom: 'book' });
	expect((await fetch(hub.url + api + 'copy')).status).toBe(404);
	expect(await readFile(join(tree.root, 'decks/copy/notes/appendix.dat'))).toEqual(binary);
	const stream = await fetch(hub.url + '/w/paper/events', { signal: AbortSignal.timeout(90_000) });
	const reader = stream.body?.getReader();
	if (!reader || stream.status !== 200) throw new Error('실험의 알림을 열 수 없습니다.');
	try {
		const saved = save(hub, route, current.tag, { ...book, title: '실험만' });
		// 앞의 복제가 받은 빌더의 답을 다시 쓰므로, 저장이 먼저 차례를 받은 것은 검사 사본이 생긴 것으로 안다.
		await vi.waitFor(async () => expect((await readdir(tmpdir())).some((name) => name.startsWith(`ph-write-${hub.pid}-`))).toBe(true), {
			timeout: 30_000, interval: 5
		});
		const handoff = post(hub, 'experiment', { action: 'try', name: 'paper' });
		const answer = await saved;
		expect(answer.status, hub.output()).toBe(204);
		expect(await (await handoff).json()).toMatchObject({
			owner: 'files', commit: (await gitIn(tree.root)('rev-parse', 'HEAD')).trim()
		});
		let received = '';
		while ((received.match(/event: decks\n/g)?.length ?? 0) < 2) {
			const event = await reader.read();
			if (event.done) throw new Error('인계 알림 전에 연결이 끊겼습니다.');
			received += new TextDecoder().decode(event.value);
		}
		// 저장한 화면이 자기 저장인지 가리도록 응답과 같은 태그를 싣는다.
		expect(received).toContain('"saved":true,"tags":' + JSON.stringify({ book: answer.headers.get('etag') }));
	} finally {
		await reader.cancel();
	}
	const after = await get(hub, route);
	expect(after.writable).toBe('0');
	expect(after.text).toContain('실험만');
	expect(await list(hub, '/w/paper/decks.json')).toEqual([['article', '책', 1], ['book', '실험만', 1], ['copy', '책 사본', 1]]);
	expect(await list(hub)).toEqual([['article', '책', 1], ['book', '책', 1]]);
	await writeFile(join(tree.root, path), format({ ...book, title: '작업 중' }));
	expect(await get(hub, route)).toEqual(after);
	expect((await save(hub, route, after.tag, book)).status).toBe(403);
	expect((await create(hub, 'another', { ...from, etag: after.tag }, '*', base)).status).toBe(403);
	expect(await readFile(join(tree.root, path), 'utf8')).toContain('작업 중');
	expect(await repo.head()).toBe(repo.initial);
	expect((await get(hub)).text).toBe(original);
}, 120_000);

it.each([
	['before', 'main'], ['after', 'main'], ['after', 'paper']
] as const)('서버가 브랜치 이동 %s에 종료되면 재시작 때 %s의 원문·인덱스를 맞춘다', async (step, branch) => {
	const repo = await fixture();
	const tree = branch === 'paper' ? await experiment(repo.root) : null;
	const root = tree?.root ?? repo.root;
	const git = gitIn(root);
	const journal = join(tree?.gitDir ?? join(root, '.git'), 'hub-write.json');
	const route = tree ? '/api/w/paper/decks/book' : api + 'book';
	const initial = (await git('rev-parse', 'HEAD')).trim();
	const hub = await repo.start(interrupt(step, branch));
	const old = await get(hub, route);
	const sent = format({ ...book, title: '저장한 책' });
	await expect(save(hub, route, old.tag, sent)).rejects.toThrow();
	const record = JSON.parse(await readFile(journal, 'utf8'));
	expect(record).toMatchObject({ from: initial, paths: [path] });
	expect((await git('rev-parse', 'HEAD')).trim()).toBe(step === 'before' ? initial : record.to);
	expect(await readFile(join(root, path), 'utf8')).toBe(original);
	const restarted = await repo.start();
	const fresh = await get(restarted, route);
	expect(fresh.text).toBe(step === 'before' ? original : sent);
	expect(await git('show', 'HEAD:' + path)).toBe(fresh.text);
	expect(await git('show', ':' + path)).toBe(fresh.text);
	expect(await readFile(join(root, path), 'utf8')).toBe(fresh.text);
	expect(existsSync(journal)).toBe(false);
	expect(await git('status', '--porcelain')).toBe('');
	if (tree) expect(await repo.head()).toBe(repo.initial);
}, 120_000);

it.each([false, true])('복제 도중 서버가 꺼지면 기록 밖 변경 유무(%s)에 따라 나머지 파일을 복구하거나 보존한다', async (external) => {
	const { root, start, git, initial } = await fixture();
	const hub = await start(interrupt('partial', 'main'));
	const journal = join(root, '.git/hub-write.json');
	const copy = 'decks/copy/deck.json';
	const appendix = 'decks/copy/notes/appendix.dat';
	await expect(create(hub, 'copy', { from: 'book', etag: tagOf(original) })).rejects.toThrow();
	const record = await readFile(journal, 'utf8');
	expect(JSON.parse(record)).toMatchObject({ from: initial, paths: [copy, appendix] });
	const saved = await readFile(join(root, copy), 'utf8');
	expect(JSON.parse(saved)).toMatchObject({ id: 'copy', derivedFrom: 'book' });
	expect(existsSync(join(root, appendix))).toBe(false);
	const other = join(root, 'outside.txt');
	if (external) await writeFile(other, '기록 밖에서 작성');
	const restarted = await start();
	if (external) {
		expect((await fetch(restarted.url + api + 'copy')).status).toBe(503);
		expect((await save(restarted, api + 'book', tagOf(original), book)).status).toBe(503);
		expect(await readFile(journal, 'utf8')).toBe(record);
		expect(await readFile(other, 'utf8')).toBe('기록 밖에서 작성');
		expect(existsSync(join(root, appendix))).toBe(false);
		expect(await git('ls-files', copy)).toBe('');
	} else {
		expect((await get(restarted, api + 'copy')).text).toBe(saved);
		expect(await readFile(join(root, appendix))).toEqual(binary);
		expect(await git('show', ':' + copy)).toBe(saved);
		expect(await git('status', '--porcelain')).toBe('');
		expect(existsSync(journal)).toBe(false);
	}
	expect(await readFile(join(root, path), 'utf8')).toBe(original);
}, 120_000);

it('바깥 수정이 있으면 HEAD만 보이고 새 확인을 받아 수락·버리기를 처리한다', async () => {
	const repo = await fixture();
	const hub = await repo.start();
	const file = join(repo.root, path);
	const at = hub.url + '/api/hub/write-review';
	const review = async () => {
		const response = await fetch(at);
		const tag = response.headers.get('etag');
		if (!tag) throw new Error('바깥 수정의 확인 태그가 없습니다.');
		return tag;
	};
	const changed = format({ ...book, title: '다른 판' });
	await writeFile(file, changed);
	expect(await get(hub)).toEqual({ text: original, tag: tagOf(original), writable: '0' });
	expect((await save(hub, api + 'book', tagOf(original), book)).status).toBe(409);
	expect(await readFile(file, 'utf8')).toBe(changed);
	expect((await post(hub, 'write-review', { action: 'accept' }, await review())).status, hub.output()).toBe(204);
	expect((await get(hub)).text).toBe(changed);
	const head = await repo.head();
	expect(head).not.toBe(repo.initial);
	await writeFile(file, original);
	const stale = await review();
	await writeFile(file, format(book));
	expect((await post(hub, 'write-review', { action: 'discard' }, stale)).status).toBe(412);
	expect(await readFile(file, 'utf8')).toBe(format(book));
	expect((await post(hub, 'write-review', { action: 'discard' }, await review())).status).toBe(204);
	expect(await readFile(file, 'utf8')).toBe(changed);
	expect(await repo.head()).toBe(head);
	expect(await repo.git('status', '--porcelain')).toBe('');
}, 120_000);
