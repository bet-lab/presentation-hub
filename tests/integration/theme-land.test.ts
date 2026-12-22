/** 실제 CLI와 adapter-node를 두 기기 역할의 임시 Git에서 실행한다. */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { FIXTURE_CONTENT, HUB } from '../helpers/build.ts';
import { gitIn } from '../helpers/content-repo.ts';
import type { Hub } from '../helpers/hub.ts';
import { hubCheck, linkContent, run } from '../helpers/hub-commands.ts';
import { PROBE_IMAGE } from '../helpers/media.ts';
import { themeCss } from '../helpers/theme.ts';
import { cli, fixture, ink, meta, put, site, tokens } from './theme-fixture.ts';

async function live(hub: Hub, repo: Awaited<ReturnType<typeof fixture>>) {
	const response = await fetch(hub.url + '/decks.json');
	expect(response.status, hub.output()).toBe(200);
	const { generation } = await response.json();
	expect(generation).toMatch(/^[a-f0-9]{16}$/);
	return {
		head: await repo.head(), index: await repo.git('ls-files', '-s'), generation,
		files: await Promise.all([ink, tokens].map((name) => readFile(join(repo.root, name), 'utf8')))
	};
}

describe('테마의 출처와 반영', { timeout: 150_000 }, () => {
	it('작업 사본과 고정한 판을 나누고, 같은 경로의 항목·조각 오류를 명령과 API에서 진단한다', async () => {
		const repo = await fixture();
		const { root, dir, start, store } = repo;
		const hub = await start(root, undefined, { HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: store });
		await cli(hub, dir, 0, 'try', 'paper');
		const draft = root + '.workspaces/paper';
		const draftHead = (await gitIn(draft)('rev-parse', 'HEAD')).trim();
		const previous = await live(hub, repo);
		const changed = { ...meta, sources: [{ item: 'site-lost', took: 'PRIVATE_BAD_SOURCE' }] };
		await put(draft, ink, changed);
		await put(draft, tokens, { sources: [{ item: site.id, piece: 'lost', took: '색' }], reinterpret: [] });
		const view = await fetch(hub.url + '/api/w/paper/themes/ink');
		expect(view.status).toBe(422);
		const issues = [
			expect.objectContaining({ file: ink, path: '/sources/0/item' }),
			expect.objectContaining({ file: tokens, path: '/sources/0/piece' })
		];
		expect((await view.json()).issues).toEqual(expect.arrayContaining(issues));
		const previousThemes = JSON.parse(await cli(hub, draft, 0, 'themes'));
		expect(previousThemes.commit).toBe(draftHead);
		expect((await gitIn(draft)('rev-parse', 'HEAD')).trim()).toBe(draftHead);
		expect(previousThemes.issues).toEqual([]);
		expect(previousThemes.themes).toEqual(expect.arrayContaining([
			{ id: 'ink', status: 'ready', themeStatus: 'candidate', errors: [] },
			{ id: 'old', status: 'ready', themeStatus: 'adopted', errors: [] }
		]));
		const checked = await cli(hub, draft, 1, 'check');
		const list = JSON.parse(await cli(hub, draft, 0, 'themes'));
		expect(list.commit).toBe((await gitIn(draft)('rev-parse', 'HEAD')).trim());
		expect(list.issues).toEqual(expect.arrayContaining(issues));
		expect(list.themes).toContainEqual(expect.objectContaining({ id: 'ink', status: 'error' }));
		const landed = await cli(hub, draft, 1, 'land');
		for (const output of [landed, checked]) {
			expect(output).toContain(ink + '#/sources/0/item');
			expect(output).toContain(tokens + '#/sources/0/piece');
			expect(output).not.toContain('PRIVATE_BAD_SOURCE');
		}
		expect(await cli(hub, draft, 1, 'share')).toContain('metadata');
		expect(await repo.bare('branch', '--list', 'paper')).toBe('');
		expect(await live(hub, repo)).toEqual(previous);
	});

	it('두 실험은 각각 유효해도 합친 판에서 조각이 사라졌다면 파일·인덱스·세대는 그대로다', async () => {
		const repo = await fixture();
		const { root, dir, git, start } = repo;
		const hash = PROBE_IMAGE.slice(6);
		const object = 'objects/' + hash.slice(0, 2);
		const image = await readFile(join(FIXTURE_CONTENT, 'media', object, hash));
		await mkdir(join(root, '.git/hub/media', object), { recursive: true });
		await writeFile(join(root, '.git/hub/media', object, hash), image);
		await put(root, 'media/meta/' + hash.slice(0, 2) + '/' + hash + '.json', { sha256: hash, size: image.length, type: 'image/png' });
		const item = 'library/items/deck-paper.json';
		const deck = { ...site, id: 'deck-paper', kind: 'deck', media: [PROBE_IMAGE] };
		const page = { image: PROBE_IMAGE };
		await put(root, item, { ...deck, detail: { pages: [page, page] } });
		await git('add', 'media', item);
		await git('commit', '-qm', '두 쪽짜리 참고 자료');
		const hub = await start();
		for (const branch of ['take', 'short']) await cli(hub, dir, 0, 'try', branch);
		const take = root + '.workspaces/take';
		const short = root + '.workspaces/short';
		await put(take, ink, { ...meta, sources: [{ item: 'deck-paper', piece: 'page-2', took: '여백' }] });
		await cli(hub, take, 0, 'check');
		await put(short, item, { ...deck, detail: { pages: [page] } });
		await cli(hub, short, 0, 'land');
		const before = await live(hub, repo);
		expect(await cli(hub, take, 1, 'land')).toContain(ink + '#/sources/0/piece');
		expect(await live(hub, repo)).toEqual(before);
		expect(await git('status', '--porcelain')).toBe('');
	});

	it('끝내지 않은 테마가 든 실험도 버린 뒤 원문대로 되살리고, 남은 문제는 되살린 사본의 검사가 알린다', async () => {
		const repo = await fixture();
		const { root, dir, start } = repo;
		const hub = await start();
		const before = await live(hub, repo);
		await cli(hub, dir, 0, 'try', 'paper');
		const draft = root + '.workspaces/paper';
		const source = (name: string) => 'themes/' + name + '/theme.json';
		const candidate = (id: string, item: string) => JSON.stringify({
			v: 1, id, name: '작업 중', status: 'candidate', sources: [{ item, took: '간격' }], reinterpret: []
		});
		const files = {
			[source('later')]: candidate('later', 'site-later'), 'themes/later/theme.css': themeCss('later'),
			[source('torn')]: '{"v":1,', 'themes/torn/theme.css': themeCss('torn'),
			[source('bare')]: candidate('bare', site.id)
		};
		for (const [path, text] of Object.entries(files)) await put(draft, path, text);
		await cli(hub, draft, 0, 'save');
		const token = /--confirm (\S+)/.exec(await cli(hub, draft, 0, 'drop', '--preview'))?.[1] ?? '';
		await cli(hub, dir, 0, 'drop', 'paper', '--confirm', token);
		expect(existsSync(draft)).toBe(false);
		const [ref, commit] = (await repo.git('for-each-ref', '--format=%(refname) %(objectname)', 'refs/hub/trash/')).trim().split(' ');
		await cli(hub, dir, 0, 'restore', ref, commit);
		expect((await gitIn(draft)('rev-parse', 'HEAD')).trim()).toBe(commit);
		for (const [path, text] of Object.entries(files)) expect(await readFile(join(draft, path), 'utf8')).toBe(text);
		await cli(hub, dir, 0, 'try', 'paper');
		const checked = await cli(hub, draft, 1, 'check');
		for (const name of ['later', 'torn', 'bare']) expect(checked).toContain('themes/' + name);
		await cli(hub, draft, 1, 'land');
		expect(await live(hub, repo)).toEqual(before);
	});

	it('작업 폴더 검사에서도 출처 오류를 찾고 정상화하면 통과한다', async () => {
		const { root } = await fixture();
		await put(root, 'tsconfig.json', '{}');
		await linkContent(root);
		await put(root, ink, { ...meta, set: 'missing' });
		const failed = await hubCheck(root);
		expect(failed.code).toBe(1);
		expect(failed.output).toContain(ink + '#/set');
		await put(root, ink, meta);
		const passed = await hubCheck(root);
		expect(passed.code, passed.output).toBe(0);
	});

	it('동기화는 고정한 원격의 잘못된 테마를 거절하고 수정된 커밋은 받아들인다', async () => {
		const repo = await fixture();
		const env = { HUB_SYNC_REMOTE: 'origin', HUB_MEDIA_STORE: repo.store };
		const hub = await repo.start(repo.second, undefined, env);
		const before = await repo.b('rev-parse', 'HEAD');
		await put(repo.root, ink, { ...meta, derivedFrom: 'absent' });
		await repo.git('commit', '-qam', '없는 앞 테마');
		await repo.git('push', '-q', 'origin', 'main');
		expect(await cli(hub, repo.dir, 1, 'sync')).toContain('metadata');
		expect(await repo.b('rev-parse', 'HEAD')).toBe(before);
		await put(repo.root, ink, { ...meta, status: 'retired' });
		await repo.git('commit', '-qam', '앞 테마 복원과 은퇴');
		await repo.git('push', '-q', 'origin', 'main');
		await cli(hub, repo.dir, 0, 'sync');
		expect((await repo.b('rev-parse', 'HEAD')).trim()).toBe(await repo.head());
		expect(await (await fetch(hub.url + '/api/themes/ink')).json()).toEqual({ ...meta, status: 'retired' });
	});

	it('정적 주소와 세대, 은퇴한 테마를 쓰는 발표와 구운 HTML에 출처와 판정이 실리지 않는다', async () => {
		const repo = await fixture();
		await put(repo.root, ink, { ...meta, status: 'retired' });
		await repo.git('commit', '-qam', '은퇴');
		const hub = await repo.start();
		await cli(hub, repo.dir, 0, 'try', 'paper');
		const { generation } = await live(hub, repo);
		const blocked = ['PRIVATE_THEME_SOURCE', 'PRIVATE_THEME_NOTE', 'PRIVATE_HUB_SOURCE'];
		for (const prefix of ['', '/w/paper', '/g/' + generation]) {
			for (const name of [ink, tokens]) {
				const response = await fetch(hub.url + prefix + '/' + name);
				expect(response.status, prefix + '/' + name).toBe(404);
				const body = await response.text();
				for (const text of blocked) expect(body.includes(text)).toBe(false);
			}
		}
		const cache = join(repo.dir, 'bake');
		vi.stubEnv('HUB_CACHE_DIR', cache);
		const baked = await run(process.execPath, ['build/bake.js', 'book', '--content', repo.root], HUB);
		expect(baked.code, baked.output).toBe(0);
		const html = await readFile(join(cache, 'exports/book.html'), 'utf8');
		expect(html.includes('data-theme="ink"')).toBe(true);
		for (const path of ['/decks/book/present', '/w/paper/decks/book/present']) {
			const response = await fetch(hub.url + path);
			expect(response.status, hub.output()).toBe(200);
			const body = await response.text();
			for (const text of blocked) {
				expect(body.includes(text)).toBe(false);
				expect(html.includes(text)).toBe(false);
			}
		}
	});
});
