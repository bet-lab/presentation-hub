import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { isHttpError } from '@sveltejs/kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { compose, type HubApp } from '../../src/apps/hub-server/compose.ts';
import type { WatchMode } from '../../src/slices/stage-build/index.server.ts';
import { tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { contentRepo, gitIn, type ContentRepo } from '../helpers/content-repo.ts';

// 허브 조립(compose)이 라이브와 작업 공간을 함께 닫는지 본다. 실제 세대 풀과 실제 빌더(build/builder.js)로 돈다.
// 내용 리포는 예제 내용을 리포 밖 임시 폴더에 복사해 git init 한 것이고, 워크트리는 그 옆에 둔다.

// 감시(watchTree)를 감싸 건 감시마다 그 폴더와 닫혔는지를 적는다. mode 가 있으면 감시의 방식을 그것으로 바꾼다(이 기기와 다른
// 방식의 길도 본다). 그 밖의 동작은 그대로다
const watches = vi.hoisted(() => ({
	mode: null as WatchMode | null,
	made: [] as { dir: string; base: string; closed: boolean }[]
}));
vi.mock('../../src/slices/stage-build/tree-watch.server.ts', async (importOriginal) => {
	const original = await importOriginal<typeof import('../../src/slices/stage-build/tree-watch.server.ts')>();
	return {
		...original,
		watchTree: (...args: Parameters<typeof original.watchTree>) => {
			const [dir, base, mode, ...rest] = args;
			const handle = original.watchTree(dir, base, watches.mode ?? mode, ...rest);
			const made = { dir, base, closed: false };
			watches.made.push(made);
			return {
				close: () => {
					handle.close();
					made.closed = true;
				}
			};
		}
	};
});

const run = promisify(execFile);
const cleanups: (() => Promise<void>)[] = [];
afterEach(() => cleanAll(cleanups.splice(0).toReversed()));

async function hubOn(): Promise<{ hub: HubApp; content: ContentRepo; draft: string }> {
	const content = await contentRepo();
	cleanups.push(content.cleanup);
	const draft = await content.addWorktree('draft', 'draft');
	const cache = await tempDir('ph-compose-cache-');
	cleanups.push(cache.cleanup);
	const data = await tempDir('ph-compose-data-');
	cleanups.push(data.cleanup);
	const hub = compose({
		PRESENTATION_CONTENT: content.root, HUB_CACHE_DIR: cache.dir, HUB_DATA_DIR: data.dir, HUB_WATCH_LIMIT: '',
		NODE_ENV: 'test', HUB_TEST_SKIP_BAKE: '1', HUB_PICTURES_AHEAD: '0', HUB_WARM_UP: '0'
	});
	cleanups.push(() => hub.close());
	return { hub, content, draft };
}

/** 알림 스트림을 끝날 때까지 읽어 받은 글을 준다 */
async function readToEnd(response: Response): Promise<string> {
	const body = response.body;
	if (body === null) throw new Error('알림 응답에 본문이 없다');
	return new Response(body).text();
}

/** 알림 스트림에서 빌드 알림 하나를 받을 때까지 읽고, 나머지는 끝날 때까지 읽는 약속과 함께 준다 */
async function firstBuild(response: Response): Promise<{ text: string; rest: Promise<string> }> {
	const body = response.body;
	if (body === null) throw new Error('알림 응답에 본문이 없다');
	const [head, tail] = body.tee();
	const reader = head.getReader();
	const decoder = new TextDecoder();
	let text = '';
	while (!text.includes('event: build\n')) {
		const chunk = await reader.read();
		if (chunk.done) throw new Error(`빌드 알림 전에 스트림이 끝났다: ${JSON.stringify(text)}`);
		text += decoder.decode(chunk.value, { stream: true });
	}
	void reader.cancel();
	return { text, rest: readToEnd(new Response(tail)) };
}

/** 이 프로세스가 띄운 자식 가운데 빌더(builder.js) 프로세스의 pid */
async function builderChildren(): Promise<number[]> {
	const { stdout } = await run('ps', ['-A', '-o', 'pid=,ppid=,command=']);
	return stdout.split('\n').flatMap((line) => {
		const found = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
		return found !== null && Number(found[2]) === process.pid && found[3].includes('builder.js') ? [Number(found[1])] : [];
	});
}

/** 건 감시 가운데 아직 닫지 않은 것의 폴더와 뿌리 */
const openWatches = (): { dir: string; base: string }[] => watches.made.filter((made) => !made.closed).map(({ dir, base }) => ({ dir, base }));

const rejection = async (promise: Promise<unknown>): Promise<unknown> =>
	promise.then(
		() => null,
		(error: unknown) => error
	);

describe('허브 조립의 작업 공간', () => {
	it('쓰기 권한을 확인할 수 없는 작업 공간도 따라잡기 기록이 남았으면 첫 빌드를 열지 않는다', async () => {
		const { hub, draft } = await hubOn();
		await hub.writes.ready;
		const admin = (await gitIn(draft)('rev-parse', '--absolute-git-dir')).trim();
		const marker = join(admin, 'hub-catchup.json');
		await writeFile(marker, '{');
		expect(await hub.workspaceStage('draft')).toEqual({ generation: null, lastBuild: null });
		expect(openWatches()).not.toContainEqual({ dir: draft, base: 'content' });
		expect(await readFile(marker, 'utf8')).toBe('{');
	});

	it('closeStreams 는 라이브의 알림 스트림과 작업 공간의 알림 스트림을 함께 닫는다', async () => {
		const { hub } = await hubOn();
		await hub.workspaceStage('draft');
		const list = await hub.decks();
		const draft = await hub.workspaceDecks('draft');
		expect(draft).not.toHaveProperty('generation');
		expect(draft).not.toHaveProperty('revision');
		expect(draft.decks.find((deck) => deck.id === 'demo')).not.toHaveProperty('bake');
		const presenter = await hub.workspacePresenter('draft', 'demo', null);
		expect(await presenter.text()).toContain('"frame":"/w/draft/decks/demo/card"');
		const live = await firstBuild(hub.events());
		const workspace = await firstBuild(hub.workspaceEvents('draft'));
		expect(live.text).toContain('"ok":true');
		expect(workspace.text).toContain('"ok":true');

		hub.closeStreams();
		const [liveEvents, workspaceEvents] = await Promise.all([live.rest, workspace.rest]);
		expect(liveEvents).toContain('event: decks\ndata: ' + JSON.stringify({ revision: list.revision }));
		expect(workspaceEvents).not.toContain('event: decks');
		// 감시는 그대로라 작업 공간은 열려 있다
		expect((await hub.workspaceStage('draft')).generation?.scenes.length).toBeGreaterThan(0);
	});

	it.each(['native', 'poll'] as const)('close 뒤에는 작업 공간을 열지 않고, 라이브와 작업 공간의 감시와 빌더가 남지 않는다(감시 방식 %s)', async (mode) => {
		watches.mode = mode;
		watches.made.length = 0;
		try {
			const { hub, content, draft } = await hubOn();
			await hub.stage();
			await hub.workspaceStage('draft');
			// 라이브와 작업 공간이 저마다 내용 뿌리에 감시를 걸었다
			expect(openWatches()).toEqual(
				expect.arrayContaining([
					{ dir: content.root, base: 'content' },
					{ dir: draft, base: 'content' }
				])
			);

			// 작업 공간이 빌드하는 동안 닫는다
			const scene = join(draft, 'scenes', 'sample-card', 'Scene.svelte');
			await writeFile(scene, `${await readFile(scene, 'utf8')}\n<!-- 닫기 전 고침 -->\n`);
			await expect.poll(builderChildren, { timeout: 30_000 }).not.toEqual([]);

			await hub.close();
			expect(await builderChildren()).toEqual([]);
			expect(openWatches()).toEqual([]);
			expect(isHttpError(await rejection(hub.workspaceStage('draft')), 404)).toBe(true);
			expect(hub.workspaceEvents('draft').status).toBe(204);
		} finally {
			watches.mode = null;
		}
	});
});
