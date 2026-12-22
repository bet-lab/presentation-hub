/** 운영 내용·기기 설정에 기대지 않는 커밋, 빌드한 허브와 CLI를 한 벌로 연다. */
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect } from 'vitest';
import { HUB_COMMAND_VERSION, HUB_COMMAND_VERSION_HEADER } from '../../src/slices/content-landing/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';
import { syncRepos } from '../helpers/sync-repos.ts';
import { themeCss } from '../helpers/theme.ts';

export const collected = { at: '2026-12-22T00:00:00Z', how: '직접 제작' };
export const site = {
	v: 1, kind: 'site', id: 'site-paper', title: '초록', collected, rights: { note: '직접 제작' }, tags: [], media: []
};
export const meta = {
	v: 1, id: 'ink', name: '먹', status: 'candidate', set: 'paper', derivedFrom: 'old',
	sources: [{ item: site.id, took: 'PRIVATE_THEME_SOURCE' }, { item: 'asset-paper', took: '서체' }],
	reinterpret: [{ from: '원 서체', how: 'change', ours: '본문 고딕', why: '숫자 폭' }],
	marks: { like: true, reasons: ['명료함'], note: 'PRIVATE_THEME_NOTE' }
};
export const ink = 'themes/ink/theme.json';
export const old = 'themes/old/theme.json';
export const tokens = 'library/hub-tokens.json';

export async function put(root: string, path: string, content: object | string) {
	const file = join(root, path);
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n');
}

export function post(hub: Hub, endpoint: string, payload: object, tag?: string) {
	return fetch(hub.url + '/api/hub/' + endpoint, {
		method: 'POST', headers: {
			origin: hub.url, 'content-type': 'application/json', [HUB_COMMAND_VERSION_HEADER]: HUB_COMMAND_VERSION,
			...(tag && { 'if-match': tag })
		}, body: JSON.stringify(payload)
	});
}

export async function cli(hub: Hub, cwd: string, code: number, ...args: string[]) {
	const result = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, ...args], cwd);
	expect(result.code, result.output + hub.output()).toBe(code);
	return result.output;
}

export async function fixture() {
	const repos = await syncRepos();
	const { first: root, a: git } = repos;
	await put(root, 'themes/old/theme.css', themeCss('old'));
	await put(root, 'themes/ink/theme.css', themeCss('ink'));
	await put(root, 'library/items/site-paper.json', site);
	await put(root, 'library/items/asset-paper.json', { ...site, id: 'asset-paper', kind: 'asset', from: site.id });
	await put(root, 'library/sets/paper.json', {
		v: 1, id: 'paper', name: '초록', about: [], members: [{ item: site.id }], created: collected
	});
	await put(root, 'library/reasons.json', { v: 1, like: ['명료함'], dislike: ['혼잡함'] });
	await put(root, 'decks/book/deck.json', {
		v: 1, id: 'book', title: '책', theme: 'ink', canvas: { w: 1280, h: 720 },
		segments: [{ id: 'first', scene: 'title', sceneVersion: 1, seed: 1, props: { title: '서문' }, beats: [], notes: 'PRIVATE_NOTES' }]
	});
	await put(root, ink, meta);
	await put(root, tokens, { sources: [{ item: site.id, took: 'PRIVATE_HUB_SOURCE' }], reinterpret: meta.reinterpret });
	await git('add', '-A');
	await git('commit', '-qm', '테마와 참고');
	const head = async () => (await git('rev-parse', 'HEAD')).trim();
	const initial = await head();
	const start = async (content = root, nodeArgs?: string[], env: Record<string, string> = {}) => {
		const hub = await startHub({
			content, nodeArgs, env: {
				pnpm_config_offline: 'true', HUB_AUTOSAVE_MS: '120000', HUB_SYNC_INTERVAL_MS: '120000',
				HUB_SYNC_QUIET_MS: '120000', ...env
			}
		});
		repos.close.push(hub.close);
		return hub;
	};
	return { ...repos, root, git, head, initial, start };
}
