/** 브라우저 요청은 실제 허브에 보내고, 응답 밖의 Git과 파일로 커밋·소유권·보관을 확인한다. */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { HUB } from '../helpers/build.ts';
import { run } from '../helpers/hub-commands.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { syncRepos } from '../helpers/sync-repos.ts';
import { gitIn } from '../helpers/content-repo.ts';
import { deviceMedia, metaPath, objectAt, sha256 } from '../helpers/media-add.ts';
import { article, book, fixture, path } from './deck-save-fixture.ts';
import { HUB_COMMAND_VERSION } from '../../src/slices/content-landing/index.server.ts';

const name = 'paper';
const api = '/api/experiments';
const file = '/api/w/paper/decks/book';
const live = '/api/decks/book';

async function get(hub: Hub, workspace = name) {
	const response = await fetch(hub.url + api + (workspace ? '?name=' + workspace : ''));
	const raw = await response.text();
	expect(response.status, raw + hub.output()).toBe(200);
	expect(response.headers.get('cache-control')).toBe('no-store');
	expect(raw).not.toMatch(/root|gitDir|refs\/|commonDir|checkout|repository|\.workspaces|"path"/);
	const tag = response.headers.get('etag');
	if (!tag) throw new Error(raw);
	return { tag, body: JSON.parse(raw) };
}

function post(hub: Hub, input: object | string, tag?: string, headers: Record<string, string> = {}) {
	return fetch(hub.url + api, {
		method: 'POST',
		headers: { origin: hub.url, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin',
			...(tag ? { [tag === '*' ? 'if-none-match' : 'if-match']: tag } : {}), ...headers },
		body: typeof input === 'string' ? input : JSON.stringify(input)
	});
}

async function apply(hub: Hub, input: object, tag?: string) {
	const response = await post(hub, { name, ...input }, tag ?? (await get(hub)).tag);
	const raw = await response.text();
	expect(response.status, raw + hub.output()).toBe(200);
	expect(raw).not.toMatch(/refs\/|\.workspaces|"path"|"root"/);
	return JSON.parse(raw);
}

async function create(hub: Hub) {
	const { body: { base } } = await get(hub, '');
	await apply(hub, { action: 'create', base }, '*');
	return get(hub);
}

async function save(hub: Hub, route: string, title: string, old?: string, deck: object = book) {
	const tag = old ?? (await fetch(hub.url + route)).headers.get('etag');
	if (!tag) throw new Error('덱이 열리지 않았습니다.');
	return fetch(hub.url + route, {
		method: 'PUT', headers: { 'content-type': 'application/json', origin: hub.url, 'if-match': tag },
		body: JSON.stringify({ ...deck, title })
	});
}

it('화면과 같은 기기 명령의 경계, 읽기 전용, 권한 인계 뒤 늦은 저장과 반영을 확인한다', async () => {
	const { start, git, root, dir, initial, head } = await fixture();
	await git('worktree', 'add', '-q', '-b', 'manual', join(dir, 'manual'));
	const hub = await start();
	const { body: { base } } = await get(hub, '');
	const create = { action: 'create', name, base };
	expect((await post(hub, create, '*', { origin: 'https://elsewhere.example' })).status).toBe(403);
	expect((await post(hub, create)).status).toBe(428);
	expect((await post(hub, create, '*', { 'sec-fetch-site': 'cross-site' })).status).toBe(403);
	for (const body of [{ ...create, name: '../paper' }, { ...create, root }, { ...create, checkout: null },
		{ ...create, action: 'try' }, JSON.stringify(create).replace('{', '{"name":"other",')]) {
		expect((await post(hub, body, '*')).status).toBe(400);
	}
	for (const route of ['experiment', 'drop']) {
		const response = await fetch(hub.url + '/api/hub/' + route, {
			method: 'POST', headers: { origin: hub.url, 'sec-fetch-site': 'same-origin',
				'content-type': 'application/json', 'x-hub-command-version': HUB_COMMAND_VERSION },
			body: JSON.stringify(route === 'experiment' ? { action: 'try', name } : { action: 'archives' })
		});
		expect(response.status).toBe(403);
	}
	expect((await fetch(hub.url + api + '?name=manual')).status).toBe(403);
	expect((await post(hub, { ...create, name: 'manual' }, '*')).status).toBe(409);
	await apply(hub, create, '*');
	const first = await get(hub);
	expect(first.body.owner).toBe('hub');
	const deckTag = (await fetch(hub.url + file)).headers.get('etag');
	if (!deckTag) throw new Error(hub.output());
	await apply(hub, { action: 'give' }, first.tag);
	const files = await get(hub);
	expect(files.body.owner).toBe('files');
	expect((await post(hub, create, '*')).status).toBe(409);
	expect((await save(hub, file, '늦은 저장', deckTag)).status).toBe(403);
	expect((await post(hub, { action: 'land', name }, first.tag)).status).toBe(412);
	const id = '0'.repeat(64);
	for (const input of [{ action: 'catchup' }, { action: 'finish' }, { action: 'abort' }, { action: 'preview' },
		{ action: 'resolve', item: id, choice: 'ours' }, { action: 'drop', token: id, remote: null }]) {
		expect((await post(hub, { ...input, name }, files.tag)).status, input.action).toBe(403);
	}
	const edited = join(root + '.workspaces', name, path);
	await writeFile(edited, '편집 중');
	expect((await post(hub, { action: 'land', name }, files.tag)).status).toBe(412);
	expect((await post(hub, { action: 'land', name }, (await get(hub)).tag)).status).toBe(409);
	expect((await post(hub, { action: 'take', name }, files.tag)).status).toBe(412);
	expect((await post(hub, { action: 'take', name }, (await get(hub)).tag)).status).toBe(409);
	expect(await readFile(edited, 'utf8')).toBe('편집 중');
	expect(await head()).toBe(initial);
}, 120_000);

it('실험과 라이브의 같은 덱을 고치고 재시작·인계·중단 후 두 부모로 해결해 고정 판만 반영한다', async () => {
	const { root, start, head, git } = await fixture();
	let hub = await start();
	const first = await create(hub);
	expect((await save(hub, file, '실험 제목')).status).toBe(204);
	expect((await post(hub, { action: 'land', name }, first.tag)).status).toBe(412);
	const ours = await get(hub);
	expect((await save(hub, live, '라이브 제목')).status).toBe(204);
	const theirs = await head();
	expect((await post(hub, { action: 'land', name }, ours.tag)).status).toBe(412);
	expect((await post(hub, { action: 'land', name }, (await get(hub)).tag)).status).toBe(409);
	await apply(hub, { action: 'catchup' });
	const conflict = await get(hub);
	expect(conflict.body.parent).toBe(theirs);
	expect(conflict.body.items).toMatchObject([{ label: '덱 book', kind: 'text' }]);
	await hub.close();
	hub = await start();
	expect(await get(hub)).toEqual(conflict);
	await apply(hub, { action: 'give' });
	await apply(hub, { action: 'take' });
	expect((await post(hub, { action: 'abort', name }, conflict.tag)).status).toBe(412);
	expect(await apply(hub, { action: 'abort' })).toEqual({ state: 'updated' });
	const work = gitIn(join(root + '.workspaces', name));
	expect((await work('rev-parse', 'HEAD')).trim()).toBe(ours.body.commit);
	expect(await work('status', '--porcelain')).toBe('');
	await apply(hub, { action: 'catchup' });
	const edited = JSON.stringify({ ...book, title: '직접 푼 제목' });
	await writeFile(join(root + '.workspaces', name, path), edited);
	const { kept } = await apply(hub, { action: 'abort' });
	expect(kept).toEqual({ commit: expect.stringMatching(/^[0-9a-f]{40}$/), files: 1 });
	expect(await work('show', kept.commit + ':catchup-abort/' + path)).toBe(edited);
	expect(await work('status', '--porcelain')).toBe('');
	await apply(hub, { action: 'catchup' });
	const { tag, body: { items } } = await get(hub);
	expect((await post(hub, { action: 'finish', name }, tag)).status).toBe(409);
	expect((await post(hub, { action: 'land', name }, tag)).status).toBe(409);
	expect((await post(hub, { action: 'resolve', name, path, choice: 'ours' }, tag)).status).toBe(400);
	const resolve = { action: 'resolve', name, item: items[0].id, choice: 'ours' };
	expect((await post(hub, { ...resolve, choice: 'current' }, tag)).status).toBe(409);
	await apply(hub, resolve, tag);
	expect((await post(hub, resolve, tag)).status).toBe(412);
	expect((await get(hub)).body.items).toEqual([]);
	await apply(hub, { action: 'finish' });
	const merged = (await work('rev-parse', 'HEAD')).trim();
	expect((await work('log', '-1', '--format=%P')).trim()).toBe(ours.body.commit + ' ' + theirs);
	expect(await head()).toBe(theirs);
	// 사람이 한 저장은 하나다. 만들 때 넣은 설정, 라이브의 커밋, 충돌을 푼 병합은 세지 않는다
	expect(Number(await work('rev-list', '--count', theirs + '..HEAD'))).toBe(3);
	expect((await get(hub)).body).toMatchObject({ unlanded: 1, decks: 1 });
	expect(await apply(hub, { action: 'land' })).toEqual({ state: 'landed', commit: merged });
	expect((await get(hub)).body).toMatchObject({ unlanded: 0, decks: 0 });
	expect(await head()).toBe(merged);
	expect(await git('show', 'HEAD:' + path)).toContain('실험 제목');
}, 180_000);

it('라이브의 변경을 가져왔는지, 가져올 것이 없었는지 가려 답한다', async () => {
	const { root, start, head } = await fixture();
	const hub = await start();
	const made = await create(hub);
	expect(made.body).toMatchObject({ unlanded: 0, decks: 0 });
	expect(await apply(hub, { action: 'catchup' })).toEqual({ state: 'unchanged', commit: made.body.commit });
	expect((await save(hub, file, '실험 제목')).status).toBe(204);
	const ours = (await get(hub)).body.commit;
	expect((await save(hub, '/api/decks/article', '라이브에서 고친 글', undefined, article)).status).toBe(204);
	expect(await apply(hub, { action: 'catchup' })).toEqual({ state: 'updated' });
	const work = gitIn(join(root + '.workspaces', name));
	expect((await work('log', '-1', '--format=%P')).trim()).toBe(ours + ' ' + await head());
	const { commit, unlanded, decks } = (await get(hub)).body;
	expect({ unlanded, decks }).toEqual({ unlanded: 1, decks: 1 });
	expect(await apply(hub, { action: 'catchup' })).toEqual({ state: 'unchanged', commit });
}, 120_000);

it('보관 확인 뒤의 추가 편집과 같은 이름으로 복원한 새 사본을 구별한다', async () => {
	const { root, start, git } = await fixture();
	const hub = await start();
	await create(hub);
	expect((await save(hub, file, '되살릴 제목')).status).toBe(204);
	const before = await get(hub);
	const preview = await apply(hub, { action: 'preview' }, before.tag);
	// 관리 창의 수와 버리기 전에 보이는 수가 같다
	expect(preview.unlanded).toBe(1);
	expect(before.body).toMatchObject({ unlanded: 1, decks: 1 });
	const drop = { action: 'drop', name, token: preview.token, remote: null };
	const at = join(root + '.workspaces', name, path);
	const original = await readFile(at);
	await writeFile(at, '뒤늦은 수정');
	expect((await post(hub, drop, before.tag)).status).toBe(412);
	expect(await readFile(at, 'utf8')).toBe('뒤늦은 수정');
	await writeFile(at, original);
	await apply(hub, drop, before.tag);
	expect(await git('branch', '--list', name)).toBe('');
	const archived = (await git('for-each-ref', '--format=%(objectname)', 'refs/hub/trash/')).trim();
	expect((await git('rev-parse', archived + '^')).trim()).toBe(before.body.commit);
	const { body, tag } = await get(hub, '');
	expect(body.archives[0].commit).toBe(archived);
	const restore = { action: 'restore', archive: body.archives[0].id };
	expect((await post(hub, restore, tag)).status).toBe(200);
	expect(await readFile(at)).toEqual(original);
	const restored = await get(hub);
	expect(restored.tag).not.toBe(before.tag);
	// 바뀐 파일 없이 버렸다가 복원한 자리는 저장으로 세지 않는다
	expect(restored.body).toMatchObject({ commit: archived, unlanded: 1, decks: 1 });
	expect((await post(hub, drop, before.tag)).status).toBe(412);
}, 120_000);

it('화면에서 내준 실험에만 매체를 저장하고 인수 후 덱과 매체를 함께 반영한다', async () => {
	const { start, root, dir, head, initial } = await fixture();
	const hub = await start();
	await create(hub);
	await apply(hub, { action: 'give' });
	const work = join(root + '.workspaces', name);
	const bytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="36" height="36"><circle r="12"/></svg>');
	const hash = sha256(bytes);
	const input = join(dir, 'circle.svg');
	await writeFile(input, bytes);
	const result = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, 'media', 'add', input], work);
	expect(result.code, result.output + hub.output()).toBe(0);
	expect(result.output).toContain('media:' + hash);
	expect(await readFile(objectAt(deviceMedia(root), hash))).toEqual(bytes);
	const meta = await readFile(join(work, metaPath(hash)));
	await apply(hub, { action: 'take' });
	expect((await save(hub, file, '그림과 함께 반영')).status).toBe(204);
	expect(await head()).toBe(initial);
	await expect(readFile(join(root, metaPath(hash)))).rejects.toMatchObject({ code: 'ENOENT' });
	const tip = await get(hub);
	expect(await apply(hub, { action: 'land' }, tip.tag)).toEqual({ state: 'landed', commit: tip.body.commit });
	expect(await readFile(join(root, metaPath(hash)))).toEqual(meta);
	expect(await readFile(join(root, path), 'utf8')).toContain('그림과 함께 반영');
}, 120_000);

it('공유 실험의 반영 실패와 보관 후 원격 삭제 실패를 구별하고 새 원격 커밋은 보존한다', async () => {
	const { first, bare, base, dir, store, close, a } = await syncRepos();
	const hub = await startHub({
		content: first,
		env: { HUB_MEDIA_STORE: store, HUB_SYNC_REMOTE: 'origin', HUB_AUTOSAVE_MS: '120000',
			HUB_SYNC_INTERVAL_MS: '120000', HUB_SYNC_QUIET_MS: '120000', pnpm_config_offline: 'true' }
	});
	close.push(hub.close);
	const cli = async (cwd: string, ...args: string[]) => {
		const result = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, ...args], cwd);
		expect(result.code, result.output + hub.output()).toBe(0);
	};
	await cli(dir, 'try', name);
	const root = join(first + '.workspaces', name);
	await cli(root, 'share');
	const shared = (await bare('rev-parse', name)).trim();
	await mkdir(join(root, 'decks/book'), { recursive: true });
	await writeFile(join(root, path), '검사를 통과하지 못하는 덱');
	await cli(root, 'save');
	await apply(hub, { action: 'take' });
	const { tag } = await get(hub);
	expect((await post(hub, { action: 'land', name }, tag)).status).toBe(422);
	expect((await a('rev-parse', 'HEAD')).trim()).toBe(base);
	const preview = await apply(hub, { action: 'preview' }, tag);
	expect(preview.remote).toBe(shared);
	const drop = { action: 'drop', token: preview.token, name, remote: shared };
	expect((await post(hub, { ...drop, remote: base }, tag)).status).toBe(409);
	await bare('update-ref', 'refs/heads/' + name, base, shared);
	expect(await apply(hub, drop, tag)).toEqual({ state: 'dropped', remote: 'failed' });
	expect((await bare('rev-parse', name)).trim()).toBe(base);
	expect((await get(hub, '')).body.archives).toHaveLength(1);
}, 150_000);
