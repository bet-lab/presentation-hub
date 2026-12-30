/** 참고가 없는 공간에서 예제를 열어 보는 것과 가져오는 것을 실제 서버의 원문과 커밋으로 가른다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { checkLibraryMedia } from '../../src/apps/library.server.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, gitIn, setAsideExampleLibrary } from '../helpers/content-repo.ts';
import { startHub } from '../helpers/hub.ts';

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
