import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { bake, offline } from '../helpers/baked-deck.ts';
import { copyExampleContent, tempDir } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';

const hash = 'bac39c3ff3e1ab9c6f2502e18d691c2cc9ab8eecb92289d23458a8eae15ef449';
const title = (id: string) => ({ id, scene: 'title', sceneVersion: 1, seed: 9, props: { title: id }, beats: [] });
const later = {
	...title('second'), scene: 'later-video', props: { clip: 'media:' + hash },
	enter: { kind: 'push', ease: 'linear', dur: 1000 }
};

let content: Awaited<ReturnType<typeof copyExampleContent>>;
let work: Awaited<ReturnType<typeof tempDir>>;
test.beforeAll(async () => {
	content = await copyExampleContent();
	work = await tempDir('ph-preload-media-');
	const dir = join(content.root, 'scenes/later-video');
	await mkdir(dir);
	await writeFile(join(dir, 'scene.ts'), `import { defineScene, media } from '@presentation-hub/scene-kit';
export default defineScene({ id: 'later-video', version: 1, name: '영상', kind: 'slide',
	props: { clip: media({ label: '영상' }) } });`);
	await writeFile(join(dir, 'Scene.svelte'), `<script lang="ts">
	import { mediaUrl, mediaReady, useHold, type SceneInput } from '@presentation-hub/scene-kit';
	let { props, phase, mode, time }: SceneInput = $props();
	const hold = useHold();
	let video: HTMLVideoElement | null = $state(null);
	$effect(() => {
		const el = video;
		if (!el) return;
		const loaded = new Promise<void>((resolve, reject) => {
			el.addEventListener('loadeddata', () => { el.currentTime = 0.75; }, { once: true });
			el.addEventListener('seeked', () => resolve(), { once: true });
			el.addEventListener('error', () => reject(el.error), { once: true });
		});
		el.src = mediaUrl(String(props.clip));
		hold(mediaReady(loaded, mode).then(() => {}));
		return () => { el.pause(); el.removeAttribute('src'); el.load(); };
	});
</script>
<div data-phase={phase} data-time={time}>영상</div>
{#if phase === 'active'}<video muted playsinline preload="auto" bind:this={video}></video>{/if}
<style>
	div { animation: pulse 5s linear infinite; }
	@keyframes pulse { from { opacity: 0.1; } to { opacity: 1; } }
</style>`);
	const demo = JSON.parse(await readFile(join(content.root, 'decks/demo/deck.json'), 'utf8'));
	const board = { ...demo.segments[0], beats: [], part: undefined, range: undefined };
	for (const [id, first] of [['conditional', title('first')], ['shared', board]] as const) {
		const segments = [first, later, title('third'), title('fourth')];
		await putDeck(content.root, id, deckJson({ id, title: id, segments }));
	}
});

test.afterAll(async () => {
	await content?.cleanup();
	await work?.cleanup();
});

const seek = (page: Page, at: number) => page.evaluate(async (to) => {
	await window.__deck.seek(to);
	await window.__deck.ready();
}, at);

declare global {
	interface Window { videoUrls: { created: string[]; revoked: string[] } }
}

for (const id of ['conditional', 'shared']) {
	test(`구운 HTML ${id}의 마지막 구간이 떠나면 영상 주소를 놓고 돌아오면 다시 만든다`, async ({ page }) => {
		test.setTimeout(90_000);
		const baked = await bake(work.dir, id, 'inline', content.root);
		await page.addInitScript(() => {
			const urls = window.videoUrls = { created: [] as string[], revoked: [] as string[] };
			const make = URL.createObjectURL.bind(URL);
			const release = URL.revokeObjectURL.bind(URL);
			URL.createObjectURL = (blob) => {
				const url = make(blob);
				if (blob instanceof Blob && blob.type.startsWith('video/')) urls.created.push(url);
				return url;
			};
			URL.revokeObjectURL = (url) => {
				if (urls.created.includes(url)) urls.revoked.push(url);
				release(url);
			};
		});
		const check = await offline(page, baked);
		const urls = () => page.evaluate(() => window.videoUrls);
		const readable = (url: string) => page.evaluate(async (src) => {
			try { return (await (await fetch(src)).blob()).size; } catch { return 0; }
		}, url);
		const [first] = (await urls()).created;
		expect(await urls()).toEqual({ created: [first], revoked: [] });
		expect(await readable(first)).toBeGreaterThan(0);
		if (id === 'shared') {
			await seek(page, 1);
			expect(await page.locator('video').evaluateAll((clips) => clips.map((el) => (el as HTMLVideoElement).currentSrc))).toEqual([first, first]);
			await seek(page, 0);
			// 조건부 장면의 실제 요소는 사라졌고, 첫 장면은 같은 영상을 계속 쓰고 있다.
			expect(await page.locator('video').evaluate((el) => (el as HTMLVideoElement).currentSrc)).toBe(first);
			await seek(page, 2);
			expect(await urls()).toEqual({ created: [first], revoked: [] });
			expect(await readable(first)).toBeGreaterThan(0);
		}
		await seek(page, 3);
		expect(await urls()).toEqual({ created: [first], revoked: [first] });
		expect(await readable(first)).toBe(0);
		await seek(page, 1);
		const next = await page.locator('.ph-stage:not([inert]) video').evaluate((el) => (el as HTMLVideoElement).currentSrc);
		expect(next).not.toBe(first);
		expect(await urls()).toEqual({ created: [first, next], revoked: [first] });
		expect(await readable(next)).toBeGreaterThan(0);
		await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
		expect(await urls()).toEqual({ created: [first, next], revoked: [first, next] });
		expect(await readable(next)).toBe(0);
		check();
	});
}
