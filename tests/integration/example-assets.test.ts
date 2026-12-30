/** 참고가 없는 공간에서 예제를 열어 보는 것과 가져오는 것을 실제 서버의 원문과 커밋으로 가른다. */
import { execFile } from 'node:child_process';
import { cp, mkdir, readFile, rename, rm, symlink, truncate, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { expect, it, onTestFinished, vi } from 'vitest';
import { checkLibraryMedia } from '../../src/apps/library.server.ts';
import { readExampleMedia, realExamplePath } from '../../src/slices/media/index.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, gitIn, setAsideExampleLibrary } from '../helpers/content-repo.ts';
import { startHub } from '../helpers/hub.ts';

const exec = promisify(execFile);
const itemPath = (id: string) => 'library/items/' + id + '.json';
const example = (path: string) => readFile(join(HUB, 'examples/content', path), 'utf8');
const kinds = { 'asset-rule-90': 'image', 'asset-life-board': 'video', 'asset-two-rules-colors': 'palette', 'asset-pretendard': 'font' };

async function emptySpace() {
	const repo = await contentRepo();
	const close: (() => Promise<void>)[] = [repo.cleanup];
	onTestFinished(async () => { try { await cleanAll([...close].reverse()); } finally { vi.unstubAllEnvs(); } });
	vi.stubEnv('HOME', join(repo.root, '..'));
	vi.stubEnv('XDG_CONFIG_HOME', join(repo.root, '..'));
	await setAsideExampleLibrary(repo);
	await repo.git('add', '-u');
	await repo.git('commit', '-qm', '참고가 없는 덱');
	const head = async () => (await repo.git('rev-parse', 'HEAD')).trim();
	const hub = await startHub({ content: repo.root, env: { pnpm_config_offline: 'true', HUB_AUTOSAVE_MS: '120000' } });
	close.push(hub.close);
	const list = async (path: string) => {
		const response = await fetch(hub.url + path);
		expect(response.status, hub.output()).toBe(200);
		return response.json();
	};
	const adopt = (id: string, headers: Record<string, string> = {}, api = '/api') => fetch(hub.url + api + '/assets/' + id + '/example', {
		method: 'POST', body: '{}', headers: { origin: hub.url, 'content-type': 'application/json', 'if-none-match': '*', ...headers }
	});
	return { ...repo, hub, head, list, adopt };
}

it('빈 공간에서 예제를 열어 봐도 내 자료와 쓰인 곳은 그대로이고, 가져온 것만 원문 그대로 원본과 함께 한 번 커밋된다', async () => {
	const { root, git, hub, head, list, adopt } = await emptySpace();
	const initial = await head();
	const examples = await list('/api/examples');
	expect(examples.writable).toBe(false);
	const assets = examples.items.filter(({ kind }: { kind: string }) => kind === 'asset');
	expect(Object.fromEntries(assets.map(({ id, detail }: { id: string; detail: { kind: string } }) => [id, detail.kind]))).toEqual(kinds);
	for (const ref of new Set<string>(assets.flatMap(({ media }: { media: string[] }) => media))) {
		expect((await fetch(hub.url + '/media/' + ref.slice('media:'.length))).status).toBe(200);
	}
	const mine = await list('/api/library');
	expect(mine).toMatchObject({ items: [], usage: [], deckMedia: [], writable: true });
	expect(await head()).toBe(initial);

	expect((await adopt('asset-rule-90', { origin: 'https://example.org' })).status).toBe(403);
	expect((await adopt('asset-absent')).status).toBe(404);
	expect(await head()).toBe(initial);

	const sources = {
		'asset-rule-90': 'deck-cellular-automata', 'asset-life-board': 'effect-life-board',
		'asset-two-rules-colors': 'deck-cellular-automata', 'asset-pretendard': 'site-cellular-patterns'
	};
	const seen = new Set<string>();
	for (const [id, source] of Object.entries(sources)) {
		const before = await head();
		const response = await adopt(id);
		const text = await response.text();
		expect(response.status, text + hub.output()).toBe(201);
		expect(text).toBe(await example(itemPath(id)));
		expect((await git('rev-parse', 'HEAD^')).trim()).toBe(before);
		const added = (await git('diff', '--name-only', '--diff-filter=A', before, 'HEAD', '--', 'library')).trim().split('\n');
		expect(added.sort()).toEqual([id, ...seen.has(source) ? [] : [source]].map(itemPath).sort());
		expect(await git('show', 'HEAD:' + itemPath(source))).toBe(await example(itemPath(source)));
		expect((await git('diff', '--name-only', '--diff-filter=M', before, 'HEAD')).trim()).toBe('');
		seen.add(source);
	}
	const done = await head();
	expect((await adopt('asset-rule-90')).status).toBe(412);
	expect(await head()).toBe(done);
	expect(await git('status', '--porcelain')).toBe('');
	expect((await list('/api/library')).items).toHaveLength(4 + seen.size);
	expect(await checkLibraryMedia({ contentRoot: root, hubRoot: HUB }, { readCheckout })).toMatchObject({ issues: [], unreadable: [], items: 4 + seen.size });
}, 120_000);

it('작업 공간에서 가져온 예제는 그 공간에만 저장하고, 원본이 이미 있으면 고쳐 쓴 원본을 덮지 않는다', async () => {
	const { root, git, hub, head, list, adopt } = await emptySpace();
	const initial = await head();
	const { base } = await list('/api/experiments');
	const made = await fetch(hub.url + '/api/experiments', {
		method: 'POST', body: JSON.stringify({ action: 'create', name: 'trial', base }),
		headers: { origin: hub.url, 'content-type': 'application/json', 'if-none-match': '*' }
	});
	expect(made.ok, await made.text()).toBe(true);
	expect((await adopt('asset-rule-90', {}, '/api/w/trial')).status, hub.output()).toBe(201);
	expect(await head()).toBe(initial);
	expect((await list('/api/library')).items).toEqual([]);

	const source = 'deck-cellular-automata';
	const written = JSON.parse(await example(itemPath(source)));
	const note = { ...written, title: '내가 고친 제목' };
	const file = join(root + '.workspaces/trial', itemPath(source));
	await writeFile(file, JSON.stringify(note));
	await gitIn(join(root + '.workspaces/trial'))('commit', '-qam', '원본 제목');
	await expect.poll(async () => (await adopt('asset-two-rules-colors', {}, '/api/w/trial')).status, { timeout: 60_000 }).toBe(201);
	expect(JSON.parse(await git('show', 'trial:' + itemPath(source)))).toEqual(note);
	expect(await git('show', 'trial:' + itemPath('asset-two-rules-colors'))).toBe(await example(itemPath('asset-two-rules-colors')));
}, 120_000);

it('id만 같은 다른 원본이 있으면 예제를 가져오지 않고 아무것도 쓰지 않는다', async () => {
	const { root, git, hub, head, adopt } = await emptySpace();
	const source = 'site-cellular-patterns';
	const written = JSON.parse(await example(itemPath(source)));
	await mkdir(join(root, 'library/items'), { recursive: true });
	await writeFile(join(root, itemPath(source)), JSON.stringify({ ...written, url: 'https://example.org/other', media: [], detail: { fonts: ['Other'] }, rights: { note: '다른 조건' } }));
	await git('add', 'library');
	await git('commit', '-qm', '이름만 같은 다른 원본');
	const before = await head();
	await expect.poll(async () => {
		const response = await adopt('asset-pretendard');
		return [response.status, (await response.json()).message];
	}, { timeout: 60_000 }).toEqual([409, expect.stringContaining('다른 참고가 내 자료에 있어')]);
	expect(await head(), hub.output()).toBe(before);
	expect(await git('status', '--porcelain')).toBe('');
	expect((await adopt('asset-rule-90')).status).toBe(201);
}, 120_000);

it('예제 폴더나 매체가 링크이면 그 밖의 파일을 읽지 않고, 매체는 한도 안의 일반 파일만 읽는다', async () => {
	const tmp = await tempDir('ph-example-link-');
	onTestFinished(tmp.cleanup);
	const [hub, outside, alias] = ['hub', 'outside', 'alias'].map((name) => join(tmp.dir, name));
	const content = join(hub, 'examples/content');
	const sha = JSON.parse(await example(itemPath('asset-rule-90'))).detail.value.slice('media:'.length);
	const object = join('media/objects', sha.slice(0, 2), sha);
	await mkdir(join(outside, dirname(object)), { recursive: true });
	await cp(join(HUB, 'examples/content', object), join(outside, object));
	await mkdir(dirname(content), { recursive: true });
	expect(await realExamplePath(hub)).toBeNull();
	await symlink(outside, content);
	expect(await realExamplePath(hub)).toBeNull();
	await expect(readExampleMedia(hub, 'media:' + sha)).rejects.toThrow();
	await rename(content, join(tmp.dir, 'link'));
	await mkdir(join(content, dirname(object)), { recursive: true });
	await symlink(join(outside, object), join(content, object));
	await expect(readExampleMedia(hub, 'media:' + sha)).rejects.toThrow();
	// 저장 차례를 붙들 수 있는 특수 파일과 한도를 넘는 파일은 읽기 전에 거절한다.
	await rm(join(content, object));
	await exec('mkfifo', [join(content, object)]);
	await expect(readExampleMedia(hub, 'media:' + sha)).rejects.toThrow('예제의 매체 파일을 확인하세요.');
	await rm(join(content, object));
	await writeFile(join(content, object), '');
	await truncate(join(content, object), 100 * 1024 * 1024 + 1);
	await expect(readExampleMedia(hub, 'media:' + sha)).rejects.toThrow('예제의 매체 파일을 확인하세요.');
	// 허브 폴더 자체는 링크로 열어도 된다.
	await symlink(HUB, alias);
	expect(await realExamplePath(alias)).toBe(join(HUB, 'examples/content'));
	expect((await readExampleMedia(alias, 'media:' + sha)).length).toBeGreaterThan(0);
});
