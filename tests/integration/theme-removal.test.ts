/** 빌드한 서버와 명령으로 같은 커밋의 쓰는 곳, 삭제와 복원, 그려 보는 검사를 확인한다. */
import { cp, mkdir, readdir, readFile, rm, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FIXTURE_CONTENT } from '../helpers/build.ts';
import { builderBarrier } from '../helpers/builder-barrier.ts';
import type { Hub } from '../helpers/hub.ts';
import { themeCss } from '../helpers/theme.ts';
import { cli, fixture, meta, put } from './theme-fixture.ts';

const folder = 'themes/spare';
const api = '/api/themes/spare';
const book = 'decks/book/deck.json';
async function prepared() {
	const repo = await fixture();
	await put(repo.root, folder + '/theme.json', { ...meta, id: 'spare', name: '여분', status: 'retired' });
	await put(repo.root, folder + '/theme.css', themeCss('spare'));
	await repo.git('add', '-A');
	await repo.git('commit', '-qm', '여분 테마');
	return repo;
}

async function tag(hub: Hub, id = 'spare') {
	const catalog = await (await fetch(hub.url + '/api/themes')).json();
	const value = catalog.folderTags?.find((entry: { id: string }) => entry.id === id)?.tag;
	expect(value).toMatch(/^"[a-f0-9]{64}"$/);
	return value;
}

const remove = (hub: Hub, value: string, id = 'spare') => fetch(hub.url + '/api/themes/' + id, {
	method: 'DELETE', headers: { origin: hub.url, 'content-type': 'application/octet-stream', 'if-match': value }
});
const restore = (hub: Hub, commit: string, id = 'spare') => fetch(hub.url + '/api/themes/' + id, {
	method: 'POST', headers: { origin: hub.url, 'if-none-match': '*', 'content-type': 'application/json' },
	body: JSON.stringify({ undelete: commit })
});
async function change(hub: Hub, path: string, values: object) {
	const response = await fetch(hub.url + path);
	return fetch(hub.url + path, {
		method: 'PUT', headers: { origin: hub.url, 'if-match': response.headers.get('etag') ?? '', 'content-type': 'application/json' },
		body: JSON.stringify(path === api ? values : { ...await response.json(), ...values })
	});
}

describe('테마 정리', { timeout: 150_000 }, () => {
	it('폴더 전체를 한 커밋으로 지우고 되돌리며 같은 이름과 바뀐 CSS를 지킨다', async () => {
		const { git, root, head, start } = await prepared();
		const hub = await start();
		const first = await tag(hub);
		await put(root, folder + '/theme.css', themeCss('spare') + '\n');
		await git('commit', '-qam', 'CSS만 바꿈');
		expect((await remove(hub, first)).status).toBe(412);
		const before = await head();
		await mkdir(join(root, folder, 'empty'));
		expect((await remove(hub, await tag(hub))).status).toBe(409);
		await rmdir(join(root, folder, 'empty'));
		const response = await remove(hub, await tag(hub));
		expect(response.status, hub.output()).toBe(200);
		const { commit } = await response.json();
		expect(commit).toBe(await head());
		expect(await git('ls-tree', 'HEAD', folder)).toBe('');
		expect((await restore(hub, commit)).status).toBe(201);
		expect(await git('diff', before, 'HEAD')).toBe('');
		const again = await remove(hub, await tag(hub));
		expect(again.status).toBe(200);
		const fresh = themeCss('spare') + '/* 새 테마 */';
		await put(root, folder + '/theme.css', fresh);
		await git('add', folder);
		await git('commit', '-qm', '같은 이름을 다시 씀');
		const replaced = await head();
		expect((await restore(hub, (await again.json()).commit)).status).toBe(412);
		expect(await head()).toBe(replaced);
		expect(await readFile(join(root, folder, 'theme.css'), 'utf8')).toBe(fresh);
		expect(await git('status', '--porcelain')).toBe('');
	});

	it('덱·최종본·파생 테마가 가리키는 원본을 알리고 남긴다', async () => {
		const { git, root, head, start } = await prepared();
		const deck = JSON.parse(await readFile(join(root, book), 'utf8'));
		await put(root, 'finals/2026-12-30-1234abcd/deck.json', { ...deck, theme: 'spare' });
		await git('add', '-A');
		await git('commit', '-qm', '보관할 덱');
		const before = await head();
		const hub = await start();
		for (const [id, use] of [['ink', '책'], ['old', '먹'], ['spare', '2026-12-30-1234abcd']]) {
			const response = await remove(hub, await tag(hub, id), id);
			expect(response.status, await response.clone().text() + hub.output()).toBe(409);
			expect((await response.json()).message).toContain(use);
		}
		expect(await head()).toBe(before);
	});

	it.each(['덱 저장', '테마 삭제'])('%s 먼저 요청하면 뒤의 쓰기를 거절한다', async (first) => {
		const repo = await prepared();
		const barrier = await builderBarrier();
		repo.close.push(barrier.cleanup);
		const loader = fileURLToPath(new URL('../helpers/swap-builder.ts', import.meta.url));
		const hub = await repo.start(repo.root, ['--import', loader], { PH_TEST_BUILDER: barrier.builderJs });
		repo.close.push(barrier.open);
		expect((await fetch(hub.url + '/decks.json')).status).toBe(200);
		const before = await tag(hub);
		const path = hub.url + '/api/decks/book';
		const current = await fetch(path);
		const body = JSON.stringify({ ...await current.json(), theme: 'spare' });
		const save = () => fetch(path, {
			method: 'PUT', body,
			headers: { origin: hub.url, 'content-type': 'application/json', 'if-match': current.headers.get('etag') ?? '' }
		});
		const erase = () => remove(hub, before);
		const starts = await barrier.starts();
		await barrier.hold();
		const saving = first === '덱 저장';
		const early = saving ? save() : erase();
		await barrier.started(starts + 1);
		const late = saving ? erase() : save();
		await barrier.open();
		expect((await early).status, hub.output()).toBe(saving ? 204 : 200);
		expect((await late).status, hub.output()).toBe(saving ? 409 : 422);
		expect(JSON.parse(await repo.git('show', 'HEAD:' + book)).theme).toBe(saving ? 'spare' : 'ink');
		expect(!!(await repo.git('ls-tree', 'HEAD', folder))).toBe(saving);
		expect(await repo.git('status', '--porcelain')).toBe('');
	});

	it('열린 실험에서 쓰면 이름을 알리고, 삭제 뒤 실험에서 쓰기 시작하면 합치지 않는다', async () => {
		const { root, dir, start, head } = await prepared();
		const hub = await start();
		await cli(hub, dir, 0, 'try', 'paper');
		const draft = root + '.workspaces/paper';
		const deck = JSON.parse(await readFile(join(root, book), 'utf8'));
		const value = await tag(hub);
		await put(draft, book, { ...deck, theme: 'spare' });
		const held = await remove(hub, value);
		expect(held.status).toBe(409);
		expect((await held.json()).message).toContain('실험 paper');
		await put(draft, book, deck);
		const removed = await remove(hub, value);
		expect(removed.status, await removed.text() + hub.output()).toBe(200);
		const before = await head();
		await put(draft, book, { ...deck, theme: 'spare' });
		expect(await cli(hub, draft, 1, 'land')).toContain('spare');
		expect(await head()).toBe(before);
	});

	it('실험에서 테마를 지운 뒤 라이브에서 보관한 최종본도 반영할 때 지킨다', async () => {
		const { root, dir, start, head, git } = await prepared();
		const hub = await start();
		await cli(hub, dir, 0, 'try', 'paper');
		const draft = root + '.workspaces/paper';
		await rm(join(draft, folder), { recursive: true });
		const deck = JSON.parse(await readFile(join(root, book), 'utf8'));
		await put(root, 'finals/2026-12-30-1234abcd/deck.json', { ...deck, theme: 'spare' });
		await git('add', 'finals');
		await git('commit', '-qm', '최종본 보관');
		const before = await head();
		expect(await cli(hub, draft, 1, 'land')).toContain('2026-12-30-1234abcd');
		expect(await head()).toBe(before);
	});

	it('장면이 넘치는 사용 안 함 테마만 건너뛰고 다시 쓰려면 두 비율을 검사한다', async () => {
		const { root, dir, start, head } = await prepared();
		const hub = await start();
		await cli(hub, dir, 0, 'try', 'paper');
		const draft = root + '.workspaces/paper';
		const path = 'scenes/sample-card';
		await cp(join(FIXTURE_CONTENT, path), join(draft, path), { recursive: true });
		const scene = path + '/Scene.svelte';
		const source = await readFile(join(draft, scene), 'utf8');
		await put(draft, scene, source.replace('font-size: 56px;', 'width: calc(300px + var(--font-size-base));'));
		await put(draft, folder + '/theme.css', themeCss('spare').replace('--font-size-base: 16px;', '--font-size-base: 2000px;'));
		await cli(hub, draft, 0, 'check');
		await cli(hub, draft, 0, 'land');
		const before = await head();
		for (const status of ['candidate', 'adopted']) {
			const failed = await change(hub, api, { status });
			expect(failed.status, hub.output()).toBe(422);
			expect((await failed.json()).message).toContain('sample-card');
		}
		expect((await change(hub, '/api/decks/book', { theme: 'spare' })).status).toBe(422);
		expect(await head()).toBe(before);
		expect((await (await fetch(hub.url + api)).json()).status).toBe('retired');
	});
});

describe('테마 삭제 직전 확인', { timeout: 180_000 }, () => {
	it('없는 테마는 404이고 저장하기 전에 연 발표 사본도 테마를 쓴다', async () => {
		const { start, head } = await prepared();
		const hub = await start();
		const before = await head();
		const value = await tag(hub);
		expect.soft((await remove(hub, value, 'absent')).status).toBe(404);
		const deck = await fetch(hub.url + '/api/decks/book');
		const shown = await fetch(hub.url + '/api/decks/book/present', {
			method: 'POST', headers: { origin: hub.url, 'if-match': deck.headers.get('etag') ?? '', 'content-type': 'application/json' },
			body: JSON.stringify({ ...await deck.json(), theme: 'spare', title: '발표 중인 책' })
		});
		expect(shown.status, await shown.text()).toBe(201);
		const response = await remove(hub, value);
		expect(response.status).toBe(409);
		expect((await response.json()).message).toContain('발표 중인 책');
		expect(await head()).toBe(before);
	});

	it('끝나지 않은 요청과 최종본의 화면 이름을 모두 알린다', async () => {
		const { start, head, root, git } = await prepared();
		const path = 'finals/2026-12-30-1234abcd/';
		const deck = JSON.parse(await readFile(join(root, book), 'utf8'));
		await put(root, path + 'deck.json', { ...deck, theme: 'spare' });
		await put(root, path + 'final.json', { v: 1, name: '겨울 학회' });
		await git('add', 'finals');
		await git('commit', '-qm', '최종본');
		const hub = await start();
		const request = await fetch(hub.url + '/api/requests', {
			method: 'POST', headers: { origin: hub.url, 'content-type': 'application/json' },
			body: JSON.stringify({ deck: null, target: { theme: 'spare' }, text: '색을 진하게 해 주세요.' })
		});
		expect(request.status, await request.text()).toBe(201);
		const before = await head();
		const response = await remove(hub, await tag(hub));
		expect(response.status).toBe(409);
		const { message } = await response.json();
		expect.soft(message).toContain('겨울 학회');
		expect.soft(message).toContain('색을 진하게 해 주세요.');
		expect(await head()).toBe(before);
	});

	it('실험에서 읽을 수 없는 덱이 있으면 실험 이름과 파일을 알린다', async () => {
		const { start, root, dir, head } = await prepared();
		const hub = await start();
		await cli(hub, dir, 0, 'try', 'paper');
		await put(root + '.workspaces/paper', book, '{');
		const before = await head();
		const response = await remove(hub, await tag(hub));
		expect(response.status).toBe(409);
		const { message } = await response.json();
		expect(message).toContain('paper');
		expect(message).toContain(book);
		expect(await head()).toBe(before);
	});

	it('실험에서 고친 테마가 라이브에서 삭제되면 비슷한 새 테마로 옮기지 않는다', async () => {
		const { start, root, dir, git, head } = await prepared();
		const hub = await start();
		await cli(hub, dir, 0, 'try', 'paper');
		const draft = root + '.workspaces/paper';
		await put(draft, folder + '/theme.css', themeCss('spare') + '\n/* 수정 */\n');
		await put(root, 'themes/fresh/theme.css', themeCss('fresh'));
		await git('add', 'themes');
		await git('commit', '-qm', '비슷한 테마');
		expect((await remove(hub, await tag(hub))).status).toBe(200);
		const before = await head();
		expect(await cli(hub, draft, 1, 'land')).toContain('themes/spare/theme.css');
		await expectThemeConflict(hub, draft);
		expect(await head()).toBe(before);
		for (const file of ['theme.css', 'theme.json']) await cli(hub, draft, 0, 'resolve', folder + '/' + file, '--theirs');
		await cli(hub, draft, 0, 'save');
		await cli(hub, draft, 0, 'land');
		expect(await readFile(join(root, 'themes/fresh/theme.css'), 'utf8')).toBe(themeCss('fresh'));
	});
});

it.each([false, true])('두 번째 허브가 먼저 올린 최종본 때문에 동기화를 멈추면 빠진 테마와 최종본을 알린다 (덱도 사용 %s)', async (both) => {
	const { start, dir, root, second, store, git, b, head } = await prepared();
	await git('push', '-q', 'origin', 'main');
	await b('pull', '--ff-only', '-q');
	await rm(join(root, folder), { recursive: true });
	await git('commit', '-qam', '테마 삭제');
	const before = await head();
	const id = '2026-12-30-1234abcd';
	const deck = JSON.parse(await readFile(join(second, book), 'utf8'));
	await put(second, 'finals/' + id + '/deck.json', { ...deck, theme: 'spare' });
	if (both) await put(second, book, { ...deck, theme: 'spare' });
	await b('add', 'finals', book);
	await b('commit', '-qm', '최종본 보관');
	await b('push', '-q', 'origin', 'main');
	const hub = await start(root, undefined, { HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: store });
	const message = await cli(hub, dir, 1, 'sync');
	expect(message).toContain(id);
	expect(message).toContain('spare');
	if (both) {
		const status = await (await fetch(hub.url + '/api/hub/sync')).json();
		expect(status.sync.report).toMatchObject({
			finalTheme: { id, theme: 'spare' }, checks: { decks: [{ deck: 'book', rule: 'theme-missing' }] }
		});
	}
	expect(await head()).toBe(before);
	const file = (await readdir(join(root, '.git'))).find((path) => path.startsWith('hub-sync-'));
	const { report } = JSON.parse(await readFile(join(root, '.git', file ?? ''), 'utf8'));
	expect(Object.keys(report).sort()).toEqual(['experiment', 'head', 'problem', 'remote', 'retry', 'stage', 'state']);
	expect(report.problem).toBe('validation');
}, 180_000);

it('실험이 더한 최종본의 테마가 라이브에서 사라졌으면 최종본과 테마 이름을 알린다', async () => {
	const { root, dir, head, start } = await prepared();
	const hub = await start();
	await cli(hub, dir, 0, 'try', 'paper');
	const draft = root + '.workspaces/paper';
	expect((await remove(hub, await tag(hub))).status).toBe(200);
	const before = await head();
	const path = 'finals/2026-12-30-1234abcd/';
	const deck = JSON.parse(await readFile(join(root, book), 'utf8'));
	await put(draft, path + 'deck.json', { ...deck, theme: 'spare' });
	await put(draft, path + 'final.json', { v: 1, name: '가을 학회' });
	const message = await cli(hub, draft, 1, 'land');
	expect(message).toContain('가을 학회');
	expect(message).toContain('spare');
	expect(await head()).toBe(before);
}, 180_000);

async function expectThemeConflict(hub: Hub, draft: string) {
	const result = await cli(hub, draft, 1, 'catchup');
	expect(result).toContain('delete');
	expect(result).toContain(folder + '/theme.css');
	expect(await readFile(join(draft, folder, 'theme.css'), 'utf8')).toContain('/* 수정 */');
	expect(await readFile(join(draft, 'themes/fresh/theme.css'), 'utf8')).toBe(themeCss('fresh'));
	await cli(hub, draft, 1, 'land');
}

it('동기화가 만든 충돌 실험도 따라잡기에서 삭제된 테마의 수정을 옮기지 않는다', async () => {
	const { start, dir, root, second, store, git, b, head } = await prepared();
	await git('push', '-q', 'origin', 'main');
	await b('pull', '--ff-only', '-q');
	await git('rm', '-rq', folder);
	await put(root, 'themes/fresh/theme.css', themeCss('fresh'));
	await put(root, 'themes/fresh/theme.json', { ...meta, id: 'fresh' });
	await git('add', 'themes');
	await git('commit', '-qm', '비슷한 새 테마');
	await put(second, folder + '/theme.css', themeCss('spare') + '\n/* 수정 */\n');
	await b('commit', '-qam', '다른 기기의 수정');
	await b('push', '-q', 'origin', 'main');
	const before = await head();
	const hub = await start(root, undefined, { HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: store });
	const name = /hub try (\S+)/.exec(await cli(hub, dir, 1, 'sync'))?.[1] ?? '';
	await cli(hub, dir, 0, 'try', name);
	await expectThemeConflict(hub, join(root + '.workspaces', name));
	expect(await head()).toBe(before);
}, 180_000);

it('파생 테마를 먼저 되돌리면 원본을 알리고 원본부터 되돌리면 둘 다 복원한다', async () => {
	const { start, head, root, git } = await fixture();
	const deck = JSON.parse(await readFile(join(root, book), 'utf8'));
	await put(root, book, { ...deck, theme: 'default' });
	await git('commit', '-qam', '기본 테마');
	const hub = await start();
	const erase = async (id: string) => {
		const response = await remove(hub, await tag(hub, id), id);
		expect(response.status).toBe(200);
		return (await response.json()).commit;
	};
	const ink = await erase('ink');
	const old = await erase('old');
	const blocked = await restore(hub, ink, 'ink');
	expect(blocked.status).toBe(409);
	expect(await blocked.json()).toMatchObject({ message: '먼저 테마 old를 되돌려 주세요.' });
	expect(await head()).toBe(old);
	expect((await restore(hub, old, 'old')).status).toBe(201);
	expect((await restore(hub, ink, 'ink')).status).toBe(201);
}, 180_000);

it('원격에 이미 테마가 없는 최종본은 앞당기기를 막지 않고 서버에 알린다', async () => {
	const { start, dir, root, second, store, git, b, head } = await prepared();
	await git('push', '-q', 'origin', 'main');
	await b('pull', '--ff-only', '-q');
	const id = '2026-12-30-1234abcd';
	await b('rm', '-rq', folder);
	await put(second, 'finals/' + id + '/deck.json', { v: 1, theme: 'spare' });
	await b('add', 'finals');
	await b('commit', '-qm', '테마가 없는 최종본');
	await b('push', '-q', 'origin', 'main');
	const hub = await start(root, undefined, { HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: store });
	await cli(hub, dir, 0, 'sync');
	expect(await head()).toBe((await b('rev-parse', 'HEAD')).trim());
	expect(hub.output()).toContain(id);
}, 180_000);
