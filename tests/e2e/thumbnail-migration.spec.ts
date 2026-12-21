/** 브라우저가 구간의 판을 옮긴 뒤에야 정해지는 매체를 실제 촬영과 조건부 요청으로 확인한다. */
import { createHash } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import { copyExampleContent, listFiles, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

let content: Awaited<ReturnType<typeof copyExampleContent>>;
let cache: Awaited<ReturnType<typeof tempDir>>;
let hub: Hub;
let file: string;

// 예제 매체 폴더에서도 찾을 수 없는 독립된 그림이다.
const png = new PNG({ width: 4, height: 4 });
png.data.fill(255);
const bytes = PNG.sync.write(png);
const hash = createHash('sha256').update(bytes).digest('hex');
const old = { id: 'old', scene: 'gallery', sceneVersion: 1, seed: 1, props: {}, beats: [] };
const current = { ...old, id: 'now', sceneVersion: 2, props: { images: ['media:' + hash] } };
const removed = { ...old, id: 'removed', props: { retired: 'media:' + '0'.repeat(64) } };

test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await copyExampleContent();
	cache = await tempDir('ph-migrate-');
	file = join(content.root, 'media/objects', hash.slice(0, 2), hash);
	await mkdir(dirname(file), { recursive: true });
	await writeFile(file, bytes);
	const dir = join(content.root, 'scenes/gallery');
	await mkdir(dir);
	await writeFile(join(dir, 'scene.ts'), `
		import { defineScene, list, media } from '@presentation-hub/scene-kit';
		export default defineScene({
			id: 'gallery', version: 2, name: '그림 모음', kind: 'slide',
			props: { images: list(media({ label: '그림' })) },
			migrate: (props) => ({ images: props.retired ? [] : ['media:${hash}'] })
		});
	`);
	await writeFile(join(dir, 'Scene.svelte'), `
		<script lang="ts">
			import { mediaUrl, type SceneInput } from '@presentation-hub/scene-kit';
			let { props }: SceneInput = $props();
		</script>
		{#each props.images as image}
			<img src={mediaUrl(image)} width="200" height="200" alt="" />
		{/each}
	`);
	hub = await startHub({ content: content.root, cacheDir: cache.dir });
});

test.afterAll(async () => {
	await hub?.close();
	await cache?.cleanup();
	await content?.cleanup();
});

/** 같은 주소의 덱을 바꿔도 매번 실제 파일을 읽고, PNG 픽셀과 HTTP 재검증 결과를 함께 본다. */
async function picture(segments: unknown[], stop: number, tag?: string) {
	await putDeck(content.root, 'jump', deckJson({ id: 'jump', title: '그림', segments }));
	const response = await fetch(hub.url + '/decks/jump/thumbnails/' + stop, {
		headers: tag ? { 'if-none-match': tag } : {}
	});
	const body = Buffer.from(await response.arrayBuffer());
	return {
		status: response.status, tag: response.headers.get('etag'), control: response.headers.get('cache-control'),
		cache: response.headers.get('x-thumbnail-cache'), engine: response.headers.get('x-thumbnail-engine'),
		pixels: response.ok ? createHash('sha256').update(PNG.sync.read(body).data).digest('hex') : null
	};
}

const fresh = { status: 200, control: 'no-store', tag: null, cache: 'bypass' };

test('판을 옮기며 더한 그림을 지우면 재검증과 재요청이 실패하고 복구하면 다시 찍는다', async ({ browserName }) => {
	test.setTimeout(120_000);
	const same = await picture([current], 0);
	expect(same.status, hub.output()).toBe(200);
	const stored = await listFiles(join(cache.dir, 'thumbnails'));
	const first = await picture([old], 0);
	expect.soft(first).toMatchObject({ ...fresh, pixels: same.pixels });
	expect(first.engine).toContain(browserName + '/');
	await rename(file, file + '.away');
	try {
		for (const tag of [first.tag ?? '*', undefined]) {
			expect.soft(await picture([old], 0, tag)).toMatchObject({ status: 503, control: 'no-store', tag: null });
		}
		expect.soft((await picture([old, current], 0)).status).toBe(422);
	} finally {
		await rename(file + '.away', file);
	}
	expect.soft(await picture([old], 0, '*')).toMatchObject({ ...fresh, pixels: same.pixels });
	expect.soft(await listFiles(join(cache.dir, 'thumbnails'))).toEqual(stored);
	expect.soft(await picture([current], 0, same.tag ?? '')).toMatchObject({ status: 304, tag: same.tag, cache: 'hit' });
});

test('판을 옮기며 뺀 매체는 첫 화면·목표 화면과 그 이웃에서 요구하지 않고 두 화면 밖에서는 캐시를 유지한다', async () => {
	test.setTimeout(120_000);
	const segments: unknown[] = Array.from({ length: 7 }, (_, i) => ({
		id: 's' + i, scene: 'title', sceneVersion: 1, seed: 1, props: { title: '제목 ' + i }, beats: []
	}));
	const base = await picture(segments, 4);
	expect(base.status, hub.output()).toBe(200);
	for (const i of [0, 1, 3, 4, 5]) {
		expect.soft(await picture(segments.with(i, removed), 4, '*'), '구간 ' + i).toMatchObject(fresh);
	}
	expect(await picture(segments.with(2, removed).with(6, old), 4)).toEqual({ ...base, cache: 'hit' });
	const absent = { ...removed, scene: 'absent' };
	const hidden = await picture(segments.with(1, absent), 4);
	expect(hidden.status).toBe(200);
	expect(await picture(segments.with(1, absent), 4)).toEqual({ ...hidden, cache: 'hit' });
	expect((await picture([absent], 0)).status).toBe(422);
});
