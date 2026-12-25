/** 지난 판의 그림을 지금의 장면으로 찍고 지금 그림과 같은 캐시를 쓰는지 실제 PNG로 확인한다. */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { contentRepo, gitIn, type ContentRepo } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

let content: ContentRepo;
let hub: Hub;

const segment = (id: string, title = id, scene = 'title') => ({ id, scene, sceneVersion: 1, seed: 1, props: { title }, beats: [] });

async function commitDeck(root: string, title: string, segments: unknown[]) {
	await putDeck(root, 'book', deckJson({ id: 'book', title: '책', segments }));
	const git = gitIn(root);
	await git('add', '--all');
	await git('commit', '--quiet', '-m', title);
	return (await git('rev-parse', 'HEAD')).trim();
}

test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await contentRepo();
});

test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

async function picture(base: string, stop: number, at?: string) {
	const response = await fetch(hub.url + base + '/decks/book/thumbnails/' + stop + (at ? '?at=' + at : ''));
	const bytes = Buffer.from(await response.arrayBuffer());
	return {
		status: response.status, cache: response.headers.get('x-thumbnail-cache'),
		pixels: response.ok ? createHash('sha256').update(PNG.sync.read(bytes).data).digest('hex') : null
	};
}

test('칸이 바뀌어 읽을 수 없는 구간을 빼고 남은 자리를 찍으며, 바뀌지 않은 자리는 지금 그림을 함께 쓴다', async () => {
	test.setTimeout(150_000);
	const old = await commitDeck(content.root, '덱 book 생성', [
		segment('a'), segment('b'), segment('gone', '옛 장면', 'retired'), segment('c')
	]);
	// 그 구간을 덱에서 뺀 뒤에 들어온 장면은 같은 판에 다른 칸을 쓴다.
	const scene = await readFile(join(content.root, 'scenes/sample-card/scene.ts'), 'utf8');
	await putDeck(content.root, 'other', deckJson({ id: 'other', title: '다른 덱' }));
	await content.git('mv', 'scenes/sample-card', 'scenes/retired');
	await writeFile(join(content.root, 'scenes/retired/scene.ts'),
		scene.replace("'sample-card'", "'retired'").replace('title: text(', 'heading: text('));
	await commitDeck(content.root, '덱 book 저장', [segment('a'), segment('b'), segment('c', '고친 글')]);
	const draft = await content.addWorktree('draft', 'draft');
	const inside = await commitDeck(draft, '실험 작업 사본 저장', [segment('draft')]);
	hub = await startHub({ content: content.root });

	const stops = await fetch(hub.url + '/decks/book/stops?at=' + old);
	expect(await stops.json(), hub.output()).toMatchObject({ stops: 3, dropped: ['gone'] });
	const now = [await picture('', 0), await picture('', 1), await picture('', 2)];
	expect(now.map(({ status, cache }) => [status, cache]), hub.output()).toEqual([[200, 'miss'], [200, 'miss'], [200, 'miss']]);
	expect(await picture('', 0, old)).toEqual({ ...now[0], cache: 'hit' });
	// 뒤 구간이 바뀐 자리는 따로 찍어도 같은 그림이다.
	expect((await picture('', 1, old)).pixels).toBe(now[1].pixels);
	const changed = await picture('', 2, old);
	expect(changed.status).toBe(200);
	expect(changed.pixels).not.toBe(now[2].pixels);
	expect((await picture('', 3, old)).status).toBe(404);

	expect((await picture('/w/draft', 0, inside)).status, hub.output()).toBe(200);
	expect(await picture('/w/draft', 0, old)).toEqual({ ...now[0], cache: 'hit' });
	expect((await picture('', 0, inside)).status).toBe(404);
});
