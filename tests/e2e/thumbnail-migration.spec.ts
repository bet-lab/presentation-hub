/** 브라우저가 구간의 판을 옮긴 뒤에야 정해지는 매체를 실제 촬영과 조건부 요청으로 확인한다. */
import { createHash } from 'node:crypto';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { PNG } from 'pngjs';
import sharp from 'sharp';
import { openDeckWithMedia } from '../../src/apps/open-deck.server.ts';
import { captureMedia } from '../../src/platform/capture-server.server.ts';
import { createThumbnails } from '../../src/slices/capture/index.server.ts';
import { segmentMediaUses } from '../../src/slices/deck-catalog/index.server.ts';
import { openMediaShelf } from '../../src/slices/media/index.server.ts';
import { previewDeck, scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, ensureInstalled, sceneMetasOf, thumbnailSource } from '../../src/slices/stage-build/index.server.ts';
import { expandDeck } from '../../src/slices/timeline/index.ts';
import { readCheckout } from '../../src/slices/workspaces/index.server.ts';
import { copyExampleContent, HUB, listFiles, quietLog, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { HUB_THEME_CONTRACT } from '../helpers/theme.ts';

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
	// 허브의 첫 빌드와 아래 시험의 빌드가 같은 폴더에서 겹친다. 의존성을 동시에 설치하다 실패하지 않게 허브보다 먼저 설치한다.
	expect(await ensureInstalled(content.root, content.root, quietLog)).toBeNull();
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

/** 매체 응답 본문과 파일 변경의 순서를 고정하되 덱, 세대, 매체 창구와 촬영 엔진은 실제 경로를 쓴다. */
async function openCapture(browserName: string, afterRead: (sha: string) => Promise<void>) {
	const contentRoot = content.root;
	const roots = { contentRoot, hubRoot: HUB, cacheDir: cache.dir };
	const generation = await buildGeneration(roots, scanScenes, HUB_THEME_CONTRACT, quietLog);
	if (!generation.ok) throw new Error(JSON.stringify(generation.errors));
	const snapshot = { generation, lastBuild: null };
	const scenes = sceneMetasOf(snapshot);
	const shelf = openMediaShelf(roots, { readCheckout });
	const pictures = createThumbnails({
		cacheDir: cache.dir, engine: browserName === 'webkit' ? 'webkit' : 'chromium',
		verifyMedia: shelf.verified,
		serveMedia: captureMedia(async (sha, range) => {
			const response = await shelf.serve(sha, range);
			if (!response.ok) return response;
			// 실제 브라우저가 고른 매체를 읽은 직후 파일을 바꾼다. 진행 중인 요청은 이미 읽은 바이트로 끝난다.
			const body = await response.arrayBuffer();
			await afterRead(sha);
			return new Response(body, response);
		})
	});
	const take = async (id: string, segments: unknown[]) => {
		await putDeck(contentRoot, id, deckJson({ id, title: '그림', segments }));
		return pictures.serve(new Request(hub.url + '/decks/' + id + '/thumbnails/0'), (document) =>
			thumbnailSource(snapshot, { deck: id, stop: '0' }, new URLSearchParams(), document, {
				open: (deck) => openDeckWithMedia({ contentRoot, id: deck, scenes }, shelf),
				preview: previewDeck,
				expand: (deck) => expandDeck(deck, scenes),
				hashes: (segment) => segmentMediaUses([segment], scenes).map(({ ref }) => ref.slice('media:'.length)),
				hasMedia: shelf.verified
			}));
	};
	return { take, shelf, close: pictures.close };
}

test('판을 옮기며 처음 참조한 원본이 촬영 중 사라지거나 바뀌면 그 요청만 409로 끝난다', async ({ browserName }) => {
	test.setTimeout(120_000);
	const stored = await listFiles(join(cache.dir, 'thumbnails'));
	const other = new PNG({ width: 4, height: 4 });
	other.data.fill(128);
	let action = '치우기';
	const capture = await openCapture(browserName, async (sha) => {
		if (sha !== hash) return;
		if (action === '치우기') await rename(file, file + '.away');
		if (action === '교체') await writeFile(file, PNG.sync.write(other));
	});
	try {
		// 이 덱의 저장된 속성에는 원본 해시도 파생본 관계도 없다. 나란히 찍는 덱은 옛 매체를 뺀다.
		const [gone, separate] = await Promise.all([capture.take('added', [old]), capture.take('removed', [removed])]);
		expect(await capture.shelf.has(hash)).toBe(false);
		action = '유지';
		const missing = await capture.take('added', [old]);
		await rename(file + '.away', file);
		const restored = await capture.take('added', [old]);
		action = '교체';
		const replaced = await capture.take('added', [old]);
		expect(await capture.shelf.has(hash)).toBe(true);
		expect.soft([gone, missing, restored, replaced, separate].map((response) => response.status)).toEqual([409, 503, 200, 409, 200]);
		for (const response of [gone, missing, restored, replaced, separate]) {
			expect(response.headers.get('cache-control')).toBe('no-store');
			expect(response.headers.get('etag')).toBeNull();
			if (!response.ok) expect(await response.text()).not.toContain(hash);
		}
		expect(await listFiles(join(cache.dir, 'thumbnails'))).toEqual(stored);
	} finally {
		await capture.close();
		await writeFile(file, bytes);
	}
});

test('판을 옮기며 더한 그림의 재생본이 촬영 중 사라지면 범위 밖 구간에서 고른 재생본이어도 409로 답한다', async ({ browserName }) => {
	test.setTimeout(120_000);
	const contentRoot = content.root;
	const webp = await sharp(bytes).webp({ lossless: true }).toBuffer();
	const play = createHash('sha256').update(webp).digest('hex');
	const path = join(contentRoot, 'media/objects', play.slice(0, 2), play);
	const relation = join(contentRoot, 'media/derived', hash);
	await mkdir(dirname(path), { recursive: true });
	await mkdir(relation, { recursive: true });
	await writeFile(path, webp);
	await writeFile(join(relation, 'webp.v1.' + play + '.json'), '{}\n');

	// 세 번째 구간만 덱 파일에서 그림을 참조한다. 첫 구간은 브라우저에서 판을 옮기며 같은 그림을 더한다.
	const middle = { ...current, id: 'second', props: { images: [] } };
	const plain = [{ ...middle, id: 'first' }, middle, current];
	const normal = await picture(plain, 0);
	expect(normal.status, hub.output()).toBe(200);
	const stored = await listFiles(join(cache.dir, 'thumbnails'));
	const capture = await openCapture(browserName, async (sha) => {
		if (sha === play) await rename(path, path + '.away');
	});
	try {
		const response = await capture.take('migrating', [old, middle, current]);
		expect(await capture.shelf.has(play)).toBe(false);
		expect.soft(response.status).toBe(409);
		expect(response.headers.get('cache-control')).toBe('no-store');
		expect(response.headers.get('etag')).toBeNull();
		expect(await listFiles(join(cache.dir, 'thumbnails'))).toEqual(stored);
		expect(await picture(plain, 0)).toEqual({ ...normal, cache: 'hit' });
	} finally {
		await capture.close();
	}
});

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
