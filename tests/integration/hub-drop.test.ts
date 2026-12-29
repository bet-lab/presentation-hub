/** 빌드한 서버와 CLI를 합성 기기·로컬 bare Git·기기별 매체 폴더만으로 검증한다. */
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { gitText } from '../../src/platform/git.server.ts';
import {
	commandCheckout, HUB_DROP_PATH, readDropCommandResponse, HUB_COMMAND_VERSION
} from '../../src/slices/content-landing/index.server.ts';
import { HUB } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';
import { syncRepos } from '../helpers/sync-repos.ts';

const name = 'report';
const query = { action: 'preview', name, checkout: null };

async function start() {
	const repos = await syncRepos();
	const data = join(repos.dir, 'state');
	const open = async (env: Record<string, string> = {}) => {
		const hub = await startHub({ content: repos.first, env: {
			HUB_DATA_DIR: data, HUB_MEDIA_STORE: repos.store, HUB_AUTOSAVE_MS: '120000',
			HUB_SYNC_INTERVAL_MS: '120000', HUB_SYNC_QUIET_MS: '120000', pnpm_config_offline: 'true', ...env
		} });
		repos.close.push(hub.close);
		return hub;
	};
	return { ...repos, open, root: join(repos.first + '.workspaces', name) };
}

async function cli(hub: Hub, cwd: string, ...args: string[]) {
	const result = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', hub.url, ...args], cwd);
	expect(result.code, result.output + hub.output()).toBe(0);
	return result.output;
}

async function post(hub: Hub, body: object | string, headers: Record<string, string> = {}) {
	return fetch(hub.url + HUB_DROP_PATH, {
		method: 'POST', headers: { origin: hub.url, 'content-type': 'application/json', 'x-hub-command-version': HUB_COMMAND_VERSION, ...headers },
		body: typeof body === 'string' ? body : JSON.stringify(body)
	});
}

async function preview(hub: Hub) {
	const response = await post(hub, query);
	const result = readDropCommandResponse(await response.json());
	if (result?.state !== 'preview') throw new Error(JSON.stringify(result) + hub.output());
	return result;
}

it('명령 판·출처·중복 필드·소유권·확인한 내용과 공유 커밋을 대조하고 보관본을 같은 이름으로 되살린다', async () => {
	const { open, dir, root, first, a, bare, base } = await start();
	const hub = await open({ HUB_SYNC_REMOTE: 'origin' });
	await cli(hub, dir, 'try', name);
	await cli(hub, root, 'share');
	const workspace = hub.url + '/w/' + name;
	const openWorkspace = () => fetch(workspace, { redirect: 'manual' });
	expect((await openWorkspace()).status).toBe(307);
	const here = await commandCheckout(root, process.env);
	if (!here) throw new Error('실험을 열 수 없습니다.');
	const { checkout } = here;
	expect((await post(hub, query, { 'x-hub-command-version': '1' })).status).toBe(409);
	expect((await post(hub, query, { 'sec-fetch-site': 'same-origin' })).status).toBe(403);
	expect((await post(hub, query, { origin: 'https://elsewhere.invalid' })).status).toBe(403);
	expect((await post(hub, '{"action":"preview","name":"report","checkout":null,"checkout":null}')).status).toBe(400);
	expect((await post(hub, JSON.stringify(query) + ' '.repeat(4096))).status).toBe(413);
	expect((await post(hub, { ...query, checkout: { ...checkout, repository: 'e'.repeat(64) } })).status).toBe(409);
	const stale = await post(hub, { ...query, checkout: { ...checkout, commit: base } });
	expect(stale.status).toBe(409);
	expect(await stale.json()).toMatchObject({ message: expect.stringMatching(/hub try report.*hub status/) });
	const manual = await post(hub, { ...query, name: 'manual' });
	expect(manual.status).toBe(409);
	expect(await manual.json()).toMatchObject({ message: expect.stringContaining('직접 만든 작업 사본') });
	const before = await preview(hub);
	expect(before.remote).toBe(checkout.commit);
	const nested = join(root, 'archive');
	await gitText(root, ['init', '--bare', nested]);
	const blocked = await post(hub, query);
	expect(blocked.status).toBe(409);
	expect(await blocked.json()).toMatchObject({ code: 'nested', message: expect.stringContaining('"archive"') });
	await rename(nested, join(dir, 'archive'));
	const file = join(root, 'article.txt');
	await writeFile(file, '아직 저장하지 않은 변경');
	const drop = { action: 'drop', name, checkout, token: before.preview.token, remote: null };
	const edited = await post(hub, drop);
	expect(edited.status).toBe(409);
	expect(await edited.json()).toMatchObject({ message: expect.stringContaining('hub drop report --preview') });
	const live = join(first, 'article.txt');
	await writeFile(live, '외부 편집');
	expect((await post(hub, query)).status).toBe(409);
	await writeFile(live, 'base\n');
	const current = (await preview(hub)).preview;
	expect(current).toMatchObject({ owner: 'files', changes: ['article.txt'], dirty: true, unlanded: 1 });
	expect((await post(hub, { ...drop, token: current.token, remote: base })).status).toBe(409);
	expect(await cli(hub, root, 'drop', '--preview')).toContain(current.token);
	await cli(hub, dir, 'drop', name, '--confirm', current.token);
	expect(existsSync(root)).toBe(false);
	expect((await fetch(workspace + '/events', { signal: AbortSignal.timeout(5000) })).status).toBe(204);
	expect((await openWorkspace()).status).toBe(404);
	expect((await bare('rev-parse', name)).trim()).toBe(checkout.commit);
	const ref = (await a('for-each-ref', '--format=%(refname)', 'refs/hub/trash/')).trim();
	const commit = (await a('rev-parse', ref)).trim();
	expect(await a('show', ref + ':article.txt')).toBe('아직 저장하지 않은 변경');
	expect(await cli(hub, dir, 'restore')).toContain(ref);
	expect((await post(hub, { action: 'restore', ref, commit: base })).status).toBe(409);
	await cli(hub, dir, 'restore', ref, commit);
	expect((await openWorkspace()).status).toBe(307);
	expect(await readFile(file, 'utf8')).toBe('아직 저장하지 않은 변경');
	expect((await preview(hub)).preview.owner).toBe('hub');
	expect((await post(hub, { ...query, checkout: { ...checkout, commit } })).status).toBe(409);
	await cli(hub, dir, 'try', name);
	const again = await post(hub, { action: 'restore', ref, commit });
	expect(again.status).toBe(409);
	const refusal = await again.json();
	expect(refusal).toMatchObject({ code: 'exists', message: expect.stringContaining('작업 사본에서 hub status') });
	expect(refusal.message).not.toContain(root);
	const restored = await preview(hub);
	expect(restored.preview.owner).toBe('files');
	await cli(hub, dir, 'drop', name, '--confirm', restored.preview.token, '--delete-remote', checkout.commit);
	expect(await bare('branch', '--list', name)).toBe('');
	expect((await a('rev-parse', ref)).trim()).toBe(commit);
});

it('확인 뒤 실제 공유 브랜치가 바뀌면 로컬 보관에 성공한 사실과 원격 삭제 실패를 함께 알린다', async () => {
	const { open, dir, root, bare, base, a } = await start();
	const hub = await open({ HUB_SYNC_REMOTE: 'origin' });
	await cli(hub, dir, 'try', name);
	await cli(hub, root, 'share');
	const { preview: inspected, remote } = await preview(hub);
	expect(remote).toBe(inspected.commit);
	const command = { action: 'drop', name, checkout: null, token: inspected.token, remote };
	await a('worktree', 'lock', root);
	expect((await post(hub, command)).status).toBe(409);
	expect((await bare('rev-parse', name)).trim()).toBe(inspected.commit);
	expect(await a('for-each-ref', '--format=%(refname)', 'refs/hub/trash/')).toBe('');
	await a('worktree', 'unlock', root);
	await bare('update-ref', 'refs/heads/' + name, base, inspected.commit);
	const response = await post(hub, command);
	const result = readDropCommandResponse(await response.json());
	expect(response.status).toBe(200);
	if (result?.state !== 'dropped') throw new Error(JSON.stringify(result));
	expect(result.remote).toBe('failed');
	expect((await bare('rev-parse', name)).trim()).toBe(base);
	expect((await a('rev-parse', result.archive.ref)).trim()).toBe(result.archive.commit);
});

it('원격 동기화 미설정에서도 서버가 기한이 지난 기기 파일과 보관본만 지우고 이력을 다시 연다', async () => {
	const { open, dir, first, store, a } = await start();
	const initial = await open();
	await cli(initial, dir, 'try', name);
	const { preview: inspected } = await preview(initial);
	await cli(initial, dir, 'drop', name, '--confirm', inspected.token);
	const ref = (await a('for-each-ref', '--format=%(refname)', 'refs/hub/trash/')).trim();
	await initial.close();
	const bytes = Buffer.from('<svg>old</svg>');
	const hash = createHash('sha256').update(bytes).digest('hex');
	const key = 'objects/' + hash.slice(0, 2) + '/' + hash;
	const device = join(first, '.git/hub/media', key);
	const other = join(store, key);
	for (const file of [device, other]) {
		await mkdir(dirname(file), { recursive: true });
		await writeFile(file, bytes);
		await utimes(file, 1000, 1000);
	}
	const hub = await open({ HUB_CLEANUP_INTERVAL_MS: '100', HUB_TEST_CLEANUP_RETENTION_MS: '100' });
	const status = async (server: Hub) => (await (await fetch(server.url + '/api/hub/sync')).json());
	await expect.poll(async () => (await status(hub)).cleanup?.entries, { timeout: 20_000 }).toHaveLength(2);
	const snapshot = await status(hub);
	expect(snapshot.sync).toBeNull();
	expect(snapshot.cleanup.entries).toEqual(expect.arrayContaining([
		expect.objectContaining({ category: 'trash-ref', name: ref }), expect.objectContaining({ category: 'media', name: key })
	]));
	expect(existsSync(device)).toBe(false);
	expect(await readFile(other)).toEqual(bytes);
	expect(await a('for-each-ref', '--format=%(refname)', ref)).toBe('');
	await hub.close();
	expect((await status(await open())).cleanup).toEqual(snapshot.cleanup);
});
