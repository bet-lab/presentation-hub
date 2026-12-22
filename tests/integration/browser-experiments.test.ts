/** 브라우저 요청은 실제 허브에 보내고, 응답 밖의 Git과 파일로 커밋·소유권·보관을 확인한다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { gitIn } from '../helpers/content-repo.ts';
import type { Hub } from '../helpers/hub.ts';
import { book, fixture, path } from './deck-save-fixture.ts';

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

async function save(hub: Hub, route: string, title: string, old?: string) {
	const tag = old ?? (await fetch(hub.url + route)).headers.get('etag');
	if (!tag) throw new Error('덱이 열리지 않았습니다.');
	return fetch(hub.url + route, {
		method: 'PUT', headers: { 'content-type': 'application/json', origin: hub.url, 'if-match': tag },
		body: JSON.stringify({ ...book, title })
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
	for (const body of [{ ...create, name: '../paper' }, { ...create, root }, { ...create, checkout: null },
		{ ...create, action: 'try' }, JSON.stringify(create).replace('{', '{"name":"other",')]) {
		expect((await post(hub, body, '*')).status).toBe(400);
	}
	for (const route of ['experiment', 'drop']) {
		const response = await fetch(hub.url + '/api/hub/' + route, {
			method: 'POST', headers: { origin: hub.url, 'sec-fetch-site': 'same-origin',
				'content-type': 'application/json', 'x-hub-command-version': '1' },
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
	for (const action of ['land', 'catchup', 'preview']) {
		expect((await post(hub, { action, name }, files.tag)).status).toBe(403);
	}
	const edited = join(root + '.workspaces', name, path);
	await writeFile(edited, '편집 중');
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
	await apply(hub, { action: 'abort' });
	const work = gitIn(join(root + '.workspaces', name));
	expect((await work('rev-parse', 'HEAD')).trim()).toBe(ours.body.commit);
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
	expect(await apply(hub, { action: 'land' })).toEqual({ state: 'landed', commit: merged });
	expect(await head()).toBe(merged);
	expect(await git('show', 'HEAD:' + path)).toContain('실험 제목');
}, 180_000);

it('보관 확인 뒤의 추가 편집과 같은 이름으로 복원한 새 사본을 구별한다', async () => {
	const { root, start, git } = await fixture();
	const hub = await start();
	await create(hub);
	expect((await save(hub, file, '되살릴 제목')).status).toBe(204);
	const before = await get(hub);
	const preview = await apply(hub, { action: 'preview' }, before.tag);
	expect(preview.unlanded).toBeGreaterThan(0);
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
	expect((await get(hub)).tag).not.toBe(before.tag);
	expect((await post(hub, drop, before.tag)).status).toBe(412);
}, 120_000);
