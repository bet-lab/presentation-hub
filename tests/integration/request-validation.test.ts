/** 격리한 Git 저장소에서 빌드한 서버와 작업 사본 명령을 함께 실행한다. */
import { createHash, randomUUID } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { inWriteQueue } from '../../src/platform/write-queue.server.ts';
import { commandRepositoryId, createExperimentOwner, prepareWriter } from '../../src/slices/content-landing/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { copyExampleContent, HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import type { Hub } from '../helpers/hub.ts';
import { cli, fixture, post, put, site } from './theme-fixture.ts';

const api = '/api/requests';
const draft = { deck: 'book', text: '이 문단을 줄여 주세요.', target: { segment: 'first' } };
const answer = { status: 'done', reply: '한 줄로 줄였습니다.' };
const etag = (raw: string) => '"' + createHash('sha256').update(raw).digest('hex') + '"';

function save(hub: Hub, path: string, body: unknown, tag?: string | null, origin = hub.url) {
	return fetch(hub.url + path, {
		method: tag === undefined ? 'POST' : 'PUT',
		headers: { origin, 'content-type': 'application/json', ...(tag && { 'if-match': tag }) },
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
}

async function get(hub: Hub, path = api) {
	const response = await fetch(hub.url + path);
	const raw = await response.text();
	expect(response.status, path + raw + hub.output()).toBe(200);
	expect(response.headers.get('cache-control')).toBe('no-store');
	return { tag: response.headers.get('etag'), raw, value: JSON.parse(raw) };
}

async function live(hub: Hub, repo: Awaited<ReturnType<typeof fixture>>) {
	const response = await fetch(hub.url + '/decks.json');
	expect(response.status, hub.output()).toBe(200);
	const { generation } = await response.json();
	expect(generation).toMatch(/^[a-f0-9]{16}$/);
	return { head: await repo.head(), index: await repo.git('ls-files', '-s'), status: await repo.git('status', '--porcelain'), generation };
}

const invalid = [
	{ deck: 'book', target: { segment: 'lost' } }, { deck: 'book', target: { scene: 'lost' } },
	{ deck: null, target: { scene: 'lost' } },
	{ deck: null, target: { item: 'site-lost' } }, { deck: null, target: { item: site.id, piece: 'page-1' } },
	{ deck: null, target: { set: 'lost' } }, { deck: null, target: { theme: 'lost' } }
];
const record = (id: string, target: object) => ({ id, at: '2026-12-22T00:00:00.000Z', text: draft.text, target, status: 'open' });

async function hubExperiment(repo: Awaited<ReturnType<typeof fixture>>) {
	return inWriteQueue(async () => {
		const live = await prepareWriter({ contentRoot: repo.root, hubRoot: HUB }, { readCheckout });
		if ('message' in live) throw new Error(live.message);
		const owner = createExperimentOwner(HUB, { readCheckout, prepare: async () => true, resolving: async () => false });
		const tree = await owner.take(live, 'paper', 'hub');
		if ('message' in tree) throw new Error(tree.message);
		return tree;
	});
}

describe('작업 공간별 요청', { timeout: 150_000 }, () => {
	it('없는 대상과 잘못된 범위는 저장·검사·반영에서 모두 거절하고 파일과 세대를 보존한다', async () => {
		const repo = await fixture();
		const hub = await repo.start();
		const before = await live(hub, repo);
		expect((await get(hub)).value).toEqual({ workspace: null, writable: true, held: false, requests: [] });
		for (const input of [
			...invalid, { deck: 'book', target: { theme: 'ink' } }, { deck: null, target: draft.target },
			{ deck: 'missing', target: { scene: 'title' } }, { deck: 'book', target: { segment: 'first', beat: 0.5 } },
			{ deck: 'book', target: { segment: 'first', region: { x: 1280, y: 0, w: 5, h: 10 } } }
		]) {
			const result = await save(hub, api, { ...draft, ...input });
			expect(result.status, JSON.stringify(input) + hub.output()).toBe(422);
			expect((await result.json()).issues.length).toBeGreaterThan(0);
		}
		expect((await save(hub, api, draft, undefined, 'https://other.example')).status).toBe(403);
		expect((await save(hub, api, { ...draft, id: randomUUID() })).status).toBe(400);
		expect((await save(hub, api, '{"deck":null,"deck":"book"}')).status).toBe(400);
		expect(await live(hub, repo)).toEqual(before);

		await cli(hub, repo.dir, 0, 'try', 'paper');
		const root = repo.root + '.workspaces/paper';
		const names = [];
		for (const { deck, target } of invalid) {
			const id = randomUUID();
			const file = (deck ? 'decks/' + deck : 'library') + '/requests/' + id + '.json';
			names.push(file);
			await put(root, file, record(id, target));
		}
		const good = randomUUID();
		const broken = randomUUID();
		const brokenText = '{"id":"중단';
		await put(root, 'decks/book/requests/' + good + '.json', record(good, draft.target));
		await put(root, 'library/requests/' + broken + '.json', brokenText);
		const list = (await get(hub, '/api/w/paper/requests')).value;
		expect(list).toMatchObject({ workspace: 'paper', writable: false });
		expect(list.requests).toHaveLength(invalid.length + 2);
		for (const row of list.requests) {
			expect(row.raw).toBe(await readFile(join(root, row.file), 'utf8'));
			if (row.id === broken) expect(row).toMatchObject({ raw: brokenText, request: null });
			else expect(row.request).toEqual(JSON.parse(row.raw));
			if (row.id === good) expect(row.issues).toEqual([]);
			else expect(row.issues[0].file).toBe(row.file);
		}
		const source = await fetch(hub.url + '/api/w/paper/requests/library/' + broken);
		expect(source.headers.get('etag')).toBe(etag(brokenText));
		expect(await source.text()).toBe(brokenText);
		const checked = await cli(hub, root, 1, 'check');
		for (const file of names) expect(checked).toContain(file);
		await cli(hub, root, 1, 'land');
		expect(await live(hub, repo)).toEqual(before);
	});

	it('공용 슬라이드 요청은 덱을 고르지 않아도 실험의 라이브러리에 저장하고 검사한다', async () => {
		const repo = await fixture();
		const { root } = await hubExperiment(repo);
		const hub = await repo.start();
		const path = '/api/w/paper/requests';
		const target = { scene: 'title' };
		const result = await save(hub, path, { deck: null, target, text: draft.text });
		expect(result.status, hub.output()).toBe(201);
		const saved = await result.json();
		expect(saved).toMatchObject({ target, text: draft.text, status: 'open' });
		const file = 'library/requests/' + saved.id + '.json';
		expect(JSON.parse(await readFile(join(root, file), 'utf8'))).toEqual(saved);
		expect((await get(hub, path)).value.requests).toMatchObject([{ file, request: saved, issues: [] }]);
		expect((await get(hub)).value.requests).toEqual([]);
		await cli(hub, repo.dir, 0, 'try', 'paper');
		await cli(hub, root, 0, 'check');
	});

	it('UUID와 시각을 발급하고 한 태그로 겹친 답 하나만 저장한다. 요청 알림만 보낸다', async () => {
		const repo = await fixture();
		const hub = await repo.start();
		const before = await live(hub, repo);
		const stream = await fetch(hub.url + '/events', { signal: AbortSignal.timeout(100_000) });
		const reader = stream.body!.getReader();
		try {
			const result = await save(hub, api, draft);
			expect(result.status, hub.output()).toBe(201);
			const saved = await result.json();
			expect(saved).toMatchObject({ target: draft.target, text: draft.text, status: 'open' });
			expect(saved.id).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
			expect(new Date(saved.at).toISOString()).toBe(saved.at);
			const path = api + '/decks/book/' + saved.id;
			const file = 'decks/book/requests/' + saved.id + '.json';
			const first = await get(hub, path);
			expect(first.value).toEqual(saved);
			expect(first.tag).toBe(etag(first.raw));
			expect(first.tag).toBe(result.headers.get('etag'));
			expect(first.raw).toBe(await readFile(join(repo.root, file), 'utf8'));
			expect((await fetch(hub.url + api + '/library/' + saved.id)).status).toBe(404);
			expect((await save(hub, path, answer, null)).status).toBe(428);
			expect((await save(hub, path, answer, 'W/' + first.tag)).status).toBe(412);
			const writes = await Promise.all([answer, { ...answer, reply: '반영했습니다.' }].map((patch) => save(hub, path, patch, first.tag)));
			expect(writes.map(({ status }) => status).sort(), hub.output()).toEqual([200, 412]);
			const after = await get(hub, path);
			expect(after.value).toMatchObject({ ...saved, status: 'done' });
			expect(after.tag).toBe(etag(after.raw));
			expect((await save(hub, path, { status: 'done', reply: after.value.reply }, after.tag)).status).toBe(200);
			expect((await repo.git('rev-list', '--count', before.head + '..HEAD')).trim()).toBe('2');
			expect((await repo.git('diff', '--name-only', before.head, 'HEAD')).trim()).toBe(file);
			expect((await live(hub, repo)).generation).toBe(before.generation);
			let events = '';
			while ((events.match(/event: requests\n/g) ?? []).length < 2) {
				const chunk = await reader.read();
				if (chunk.done) throw new Error('알림이 끊겼습니다.');
				events += new TextDecoder().decode(chunk.value);
			}
			const changes = events.slice(events.indexOf('event: requests'));
			expect(changes).not.toMatch(/event: (build|decks|library)\n/);
			expect(changes).toContain(JSON.stringify({ deck: 'book', id: saved.id }));
		} finally {
			await reader.cancel();
		}
	});

	it('서버가 이미 있는 UUID를 다시 발급하면 새 글로 덮어쓰지 않는다', async () => {
		const repo = await fixture();
		const id = randomUUID();
		const file = 'decks/book/requests/' + id + '.json';
		await put(repo.root, file, record(id, draft.target));
		const deck = JSON.parse(await readFile(join(repo.root, 'decks/book/deck.json'), 'utf8'));
		const copy = { ...record(id, draft.target), text: '옮긴 덱의 요청' };
		await put(repo.root, 'decks/copy/deck.json', { ...deck, id: 'copy' });
		await put(repo.root, 'decks/copy/requests/' + id + '.json', copy);
		await repo.git('add', file, 'decks/copy');
		await repo.git('commit', '-qm', '먼저 쓴 요청과 덱 사본');
		const original = await readFile(join(repo.root, file), 'utf8');
		const fixed = `import crypto from 'node:crypto'; import { syncBuiltinESMExports } from 'node:module';
			crypto.randomUUID = () => '${id}'; syncBuiltinESMExports();`;
		const hub = await repo.start(repo.root, ['--import', 'data:text/javascript,' + encodeURIComponent(fixed)]);
		const before = await live(hub, repo);
		expect((await get(hub, api + '/decks/book/' + id)).raw).toBe(original);
		expect((await get(hub, api + '/decks/copy/' + id)).value).toEqual(copy);
		expect((await save(hub, api, { ...draft, text: '새 글' })).status, hub.output()).toBe(412);
		expect(await readFile(join(repo.root, file), 'utf8')).toBe(original);
		expect(await live(hub, repo)).toEqual(before);
	});

	it('읽기 전용 공개 예제는 빈 목록을 보이고 새 요청을 받지 않는다', async () => {
		const repo = await fixture();
		const example = await copyExampleContent();
		repo.close.push(example.cleanup);
		const hub = await repo.start(example.root);
		expect((await get(hub)).value).toEqual({ workspace: null, writable: false, held: false, requests: [] });
		expect((await save(hub, api, { deck: null, target: { theme: 'default' }, text: draft.text })).status).toBe(403);
		expect((await fetch(hub.url + '/decks')).status).toBe(200);
	});

	it('인계 전후 소유권과 같은 이름의 요청을 구별하고 다른 저장소·오래된 판·중단 상태를 막는다', async () => {
		const repo = await fixture();
		const tree = await hubExperiment(repo);
		const hub = await repo.start();
		const branch = '/api/w/paper/requests';
		const request = { deck: null, target: { theme: 'ink' }, text: draft.text };
		const result = await save(hub, branch, request);
		expect(result.status, hub.output()).toBe(201);
		const { id } = await result.json();
		const path = branch + '/library/' + id;
		const { tag, raw } = await get(hub, path);
		expect((await fetch(hub.url + api + '/library/' + id)).status).toBe(404);
		const file = 'library/requests/' + id + '.json';
		const original = await live(hub, repo);
		const git = gitIn(tree.root);
		const head = async () => (await git('rev-parse', 'HEAD')).trim();
		const before = await head();
		const input = { root: tree.root, branch: 'paper', repository: commandRepositoryId(tree.commonDir), deck: null, id };
		expect((await post(hub, 'request', { ...input, action: 'read' })).status).toBe(403);
		const marker = join(tree.gitDir, 'hub-catchup.json');
		await writeFile(marker, '중단', { flag: 'wx' });
		expect((await fetch(hub.url + path)).status).toBe(503);
		expect((await save(hub, path, answer, tag)).status).toBe(409);
		await unlink(marker);
		expect((await post(hub, 'experiment', { action: 'try', name: 'paper' })).status).toBe(200);
		expect((await get(hub, branch)).value.writable).toBe(false);
		expect((await save(hub, path, answer, tag)).status).toBe(403);
		const command = { ...input, action: 'reply', ...answer };
		for (const bad of [
			{ ...command, root: repo.root }, { ...command, branch: 'main' },
			{ ...command, repository: '0'.repeat(64) }
		]) expect((await post(hub, 'request', bad, tag!)).status).toBe(403);
		expect(await head()).toBe(before);
		expect(await readFile(join(tree.root, file), 'utf8')).toBe(raw);
		const read = await post(hub, 'request', { ...input, action: 'read' });
		expect(await read.json()).toMatchObject({ state: 'read', head: before, request: JSON.parse(raw) });
		expect(read.headers.get('etag')).toBe(tag);
		const first = await post(hub, 'request', command, tag!);
		expect(first.status, hub.output()).toBe(200);
		expect(await first.json()).toMatchObject({ state: 'saved', head: await head(), request: { ...answer, id } });
		expect((await post(hub, 'request', command, tag!)).status).toBe(412);
		expect((await git('rev-list', '--count', before + '..HEAD')).trim()).toBe('1');
		expect(await live(hub, repo)).toEqual(original);
	});

	it('같은 파일의 다른 답을 실험과 라이브에서 구분하고 불명·충돌 때 원문과 라이브 세대를 보존한다', async () => {
		const repo = await fixture();
		const hub = await repo.start();
		const created = await save(hub, api, { deck: null, target: { item: site.id }, text: draft.text });
		expect(created.status, hub.output()).toBe(201);
		const { id } = await created.json();
		const suffix = '/library/' + id;
		const path = api + suffix;
		const original = await get(hub, path);
		await cli(hub, repo.dir, 0, 'try', 'paper');
		const root = repo.root + '.workspaces/paper';
		const git = gitIn(root);
		const head = async () => (await git('rev-parse', 'HEAD')).trim();
		const repository = commandRepositoryId(join(repo.root, '.git'));
		const before = await head();
		const command = { root, branch: 'paper', repository, deck: null, id, action: 'reply', ...answer };
		const journal = join((await git('rev-parse', '--absolute-git-dir')).trim(), 'hub-write.json');
		await writeFile(journal, '중단', { flag: 'wx' });
		const unknown = await post(hub, 'request', command, original.tag!);
		expect(unknown.status).toBe(503);
		expect(await unknown.json()).toMatchObject({ state: 'unknown' });
		expect(await head()).toBe(before);
		expect(await readFile(journal, 'utf8')).toBe('중단');
		await unlink(journal);
		expect((await post(hub, 'request', command, original.tag!)).status).toBe(200);
		const branch = '/api/w/paper/requests' + suffix;
		const onBranch = await get(hub, branch);
		expect(onBranch.value).toMatchObject(answer);
		expect(await get(hub, path)).toEqual(original);
		const liveAnswer = { ...answer, reply: '다른 답입니다.' };
		const main = { ...command, ...liveAnswer, branch: 'main', root: repo.root };
		expect((await post(hub, 'request', main, original.tag!)).status).toBe(200);
		const updated = await get(hub, path);
		expect(updated.value).toMatchObject(liveAnswer);
		const previous = await live(hub, repo);
		const result = await post(hub, 'land', { branch: 'paper', checkout: { repository, commit: await head() } });
		expect(result.status).toBe(409);
		expect(await result.json()).toMatchObject({ code: 'conflict' });
		expect(await live(hub, repo)).toEqual(previous);
		expect(await get(hub, path)).toEqual(updated);
		expect(await get(hub, branch)).toEqual(onBranch);
	});

	it('다른 두 브랜치의 같은 대상·시각을 합쳐도 두 요청을 남기고 덱 목록 판을 보존한다', async () => {
		const repo = await fixture();
		const hub = await repo.start();
		await cli(hub, repo.dir, 0, 'try', 'first');
		await cli(hub, repo.dir, 0, 'try', 'second');
		const ids = [randomUUID(), randomUUID()];
		const roots = ['first', 'second'].map((name) => repo.root + '.workspaces/' + name);
		for (const [i, root] of roots.entries()) {
			await put(root, 'decks/book/requests/' + ids[i] + '.json', record(ids[i], draft.target));
			await cli(hub, root, 0, 'save');
		}
		await cli(hub, roots[0], 0, 'land');
		const decks = async () => (await (await fetch(hub.url + '/decks.json')).json()).revision;
		const previous = await decks();
		await cli(hub, roots[1], 0, 'land');
		expect((await get(hub)).value.requests.map((row: { id: string }) => row.id).sort()).toEqual(ids.sort());
		expect(await decks()).toBe(previous);
	});

	it('원격에 없는 대상을 라이브에서 보충하지 않고, 고친 판을 받으면 요청만 알린다', async () => {
		const repo = await fixture();
		const id = randomUUID();
		const file = 'library/requests/' + id + '.json';
		await put(repo.second, file, record(id, { item: site.id }));
		await repo.b('add', file);
		await repo.b('commit', '-qm', '항목이 없는 요청');
		await repo.bare('fetch', '-q', repo.second, 'main:main');
		const hub = await repo.start(repo.root, undefined, { HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: repo.store });
		const before = await live(hub, repo);
		// 매체 문제로 알리지 않는다. 어느 요청인지는 서버 로그에 남는다.
		expect(await cli(hub, repo.dir, 1, 'sync')).toContain('(requests)');
		expect(hub.output()).toContain(file);
		expect(await live(hub, repo)).toEqual(before);
		expect((await get(hub)).value.requests).toEqual([]);
		expect((await repo.bare('rev-parse', 'main')).trim()).toBe((await repo.b('rev-parse', 'HEAD')).trim());

		// 두 기기의 항목은 같은 바이트다. 합친 뒤 라이브에는 요청 하나만 추가된다.
		await put(repo.second, 'library/items/site-paper.json', site);
		await repo.b('add', 'library/items/site-paper.json');
		await repo.b('commit', '-qm', '요청 대상 추가');
		await repo.bare('fetch', '-q', repo.second, 'main:main');
		const revision = async () => (await (await fetch(hub.url + '/decks.json')).json()).revision;
		const previous = await revision();
		const stream = await fetch(hub.url + '/events', { signal: AbortSignal.timeout(90_000) });
		const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
		try {
			await cli(hub, repo.dir, 0, 'sync');
			let events = '';
			while (!events.includes('event: requests\ndata: ' + JSON.stringify({ deck: null, id }) + '\n\n')) {
				const chunk = await reader.read();
				if (chunk.done) throw new Error('요청 수신 알림이 끊겼습니다.');
				events += chunk.value;
			}
			expect(events).not.toContain('event: library\n');
		} finally {
			await reader.cancel();
		}
		expect(await revision()).toBe(previous);
		expect((await live(hub, repo)).generation).toBe(before.generation);
		expect((await repo.git('diff', '--name-only', before.head, 'HEAD')).trim()).toBe(file);
		expect((await repo.bare('rev-parse', 'main')).trim()).toBe(await repo.head());
		expect((await get(hub)).value.requests).toMatchObject([{ file, id, issues: [], request: record(id, { item: site.id }) }]);
	});

	it('라이브에 직접 커밋한 대상 없는 요청은 원격에 올리지 않고, 고치면 올린다', async () => {
		const repo = await fixture();
		const id = randomUUID();
		const file = 'library/requests/' + id + '.json';
		await put(repo.root, file, record(id, { item: 'site-lost' }));
		await repo.git('add', file);
		await repo.git('commit', '-qm', '없는 항목의 요청');
		const remote = () => repo.bare('rev-parse', 'main').then((oid) => oid.trim());
		const before = await remote();
		const hub = await repo.start(repo.root, undefined, { HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: repo.store });
		expect(await cli(hub, repo.dir, 1, 'sync')).toContain('(requests)');
		expect(hub.output()).toContain(file);
		expect(await remote()).toBe(before);
		// 요청을 남긴 뒤에 대상을 들였다. 그 판부터는 대상이 있다.
		await cli(hub, repo.dir, 0, 'try', 'paper');
		const root = repo.root + '.workspaces/paper';
		await put(root, 'library/items/site-lost.json', { ...site, id: 'site-lost' });
		await cli(hub, root, 0, 'land');
		await cli(hub, repo.dir, 0, 'sync');
		expect(await remote()).toBe(await repo.head());
	});
});
