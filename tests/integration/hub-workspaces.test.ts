import { execFile } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { isHttpError } from '@sveltejs/kit';
import { afterEach, describe, expect, it } from 'vitest';
import { compose, type HubApp } from '../../src/apps/hub-server/compose.ts';
import { tempDir } from '../helpers/build.ts';
import { contentRepo, type ContentRepo } from '../helpers/content-repo.ts';

// 허브 조립(compose)이 라이브와 작업 공간을 함께 닫는지 본다. 실제 세대 풀과 실제 빌더(build/builder.js)로 돈다.
// 내용 리포는 예제 내용을 리포 밖 임시 폴더에 복사해 git init 한 것이고, 워크트리는 그 옆에 둔다.

const run = promisify(execFile);
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).toReversed()) await cleanup();
});

async function hubOn(): Promise<{ hub: HubApp; content: ContentRepo; draft: string }> {
	const content = await contentRepo();
	cleanups.push(content.cleanup);
	const draft = await content.addWorktree('draft', 'draft');
	const cache = await tempDir('ph-compose-cache-');
	cleanups.push(cache.cleanup);
	const hub = compose({ PRESENTATION_CONTENT: content.root, HUB_CACHE_DIR: cache.dir, HUB_WATCH_LIMIT: '', HUB_CARD_PLAYER_LIMIT: '' });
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

/** 감시가 쥐는 자원(운영체제의 파일 감시와 훑어 견주는 감시의 타이머)의 수 */
const watchResources = (): number => process.getActiveResourcesInfo().filter((kind) => kind === 'FSEventWrap' || kind === 'Timeout').length;

const rejection = async (promise: Promise<unknown>): Promise<unknown> =>
	promise.then(
		() => null,
		(error: unknown) => error
	);

describe('허브 조립의 작업 공간', () => {
	it('closeStreams 는 라이브의 알림 스트림과 작업 공간의 알림 스트림을 함께 닫는다', async () => {
		const { hub } = await hubOn();
		await hub.workspaceStage('draft');
		const live = await firstBuild(hub.events());
		const workspace = await firstBuild(hub.workspaceEvents('draft'));
		expect(live.text).toContain('"ok":true');
		expect(workspace.text).toContain('"ok":true');

		hub.closeStreams();
		await Promise.all([live.rest, workspace.rest]);
		// 감시는 그대로라 작업 공간은 열려 있다
		expect((await hub.workspaceStage('draft')).generation?.scenes.length).toBeGreaterThan(0);
	});

	it('close 뒤에는 작업 공간을 열지 않고, 라이브와 작업 공간의 감시와 빌더가 남지 않는다', async () => {
		const before = watchResources();
		const { hub, draft } = await hubOn();
		await hub.stage();
		await hub.workspaceStage('draft');
		expect(watchResources()).toBeGreaterThan(before);

		// 작업 공간이 빌드하는 동안 닫는다
		const scene = join(draft, 'scenes', 'sample-card', 'Scene.svelte');
		await writeFile(scene, `${await readFile(scene, 'utf8')}\n<!-- 닫기 전 고침 -->\n`);
		await expect.poll(builderChildren, { timeout: 30_000 }).not.toEqual([]);

		await hub.close();
		expect(await builderChildren()).toEqual([]);
		// 처음에 있던 다른 타이머가 그사이 끝났을 수 있어 처음보다 많지 않은지 본다
		expect(watchResources()).toBeLessThanOrEqual(before);
		expect(isHttpError(await rejection(hub.workspaceStage('draft')), 404)).toBe(true);
		expect(hub.workspaceEvents('draft').status).toBe(204);
	});
});
