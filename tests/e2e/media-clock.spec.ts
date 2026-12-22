import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { ready } from '../helpers/baked-deck.ts';
import { copyExampleContent } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 같은 영상을 쓰는 두 구간. 매체 준비뿐 아니라 장면의 첫 그리기(useHold)도 영상의 첫 화면을 기다린다.
const clip = 'media:bac39c3ff3e1ab9c6f2502e18d691c2cc9ab8eecb92289d23458a8eae15ef449';
let content: Awaited<ReturnType<typeof copyExampleContent>>;
let hub: Hub;
test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await copyExampleContent();
	const dir = join(content.root, 'scenes/clip-clock');
	await mkdir(dir);
	await writeFile(join(dir, 'scene.ts'), `import { defineScene, media } from '@presentation-hub/scene-kit';
export default defineScene({ id: 'clip-clock', version: 1, name: '영상', kind: 'slide', props: { clip: media({ label: '영상' }) } });`);
	await writeFile(join(dir, 'Scene.svelte'), `<script lang="ts">
	import { mediaUrl, mediaReady, useHold, type SceneInput } from '@presentation-hub/scene-kit';
	let { props, phase, mode, time }: SceneInput = $props();
	const hold = useHold();
	let video: HTMLVideoElement | null = $state(null);
	$effect(() => {
		const el = video;
		if (!el) return;
		const loaded = new Promise<void>((resolve, reject) => {
			el.addEventListener('loadeddata', () => resolve(), { once: true });
			el.addEventListener('error', () => reject(el.error), { once: true });
		});
		el.src = mediaUrl(String(props.clip));
		hold(mediaReady(loaded, mode).then(() => {}));
		return () => { el.pause(); el.removeAttribute('src'); el.load(); };
	});
</script>
<button type="button" data-phase={phase} data-time={time}>뒤에 나오는 영상</button>
<video muted playsinline preload="auto" bind:this={video}></video>
<style>
	button { animation: pulse 30s linear infinite; }
	@keyframes pulse { from { opacity: 0.1; } to { opacity: 1; } }
	@media (prefers-reduced-motion: reduce) { button { animation-play-state: paused; } }
</style>`);
	const first = { id: 'first', scene: 'title', sceneVersion: 1, seed: 9, props: { title: '첫 장' }, beats: [] };
	// macOS CI 러너의 WebKit은 브라우저를 띄우고 처음 여는 영상의 첫 화면까지 2초를 넘길 때가 있다. 그래도 전환 중에 도착할 만큼 길게 둔다.
	// 동작 줄이기 시험은 거꾸로 영상보다 전환이 먼저 끝나야 하므로 짧은 덱을 따로 쓴다.
	for (const [name, kind, dur] of [['push', 'push', 8000], ['zoom', 'zoom', 8000], ['short', 'push', 1000]] as const) {
		const id = 'clock-' + name;
		const second = { ...first, id: 'second', scene: 'clip-clock', props: { clip }, enter: { kind, ease: 'linear', dur } };
		await putDeck(content.root, id, deckJson({ id, title: '영상', segments: [first, second, { ...second, id: 'third' }] }));
	}
	hub = await startHub({ content: content.root });
});
test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

const button = 'button[data-phase]';
const clock = (page: Page) => page.locator(button).first().evaluate((el) => {
	const motion = el.getAnimations()[0];
	return {
		phase: el.getAttribute('data-phase'), input: Number(el.getAttribute('data-time')),
		state: motion?.playState, ms: Number(motion?.currentTime), opacity: Number(getComputedStyle(el).opacity)
	};
});

// 실제 재생과 CSS 시계는 그대로 두고, 공유 영상의 HEAD 응답만 붙잡는다.
async function delayed(page: Page, name: string) {
	const gate = Promise.withResolvers<void>();
	const seen = Promise.withResolvers<void>();
	await page.route('**/media/*', async (route) => {
		if (route.request().method() === 'HEAD') {
			seen.resolve();
			await gate.promise;
		}
		await route.continue();
	});
	await page.goto(hub.url + '/decks/clock-' + name + '/present', { waitUntil: 'domcontentloaded' });
	await seen.promise;
	await expect(page.locator(button)).toHaveAttribute('data-phase', 'idle');
	return gate.resolve;
}

for (const [kind, at] of [['push', 0.44], ['zoom', 0.23]] as const) {
	test(`${kind} 중 첫 영상이 도착해도 CSS 시계와 불투명도가 되감기지 않는다`, async ({ page }) => {
		const release = await delayed(page, kind);
		try {
			// 숨은 시계가 그냥 흘렀다면 응답 뒤 장면 시각을 넣을 때 뒤로 뛴다.
			await page.waitForTimeout(1300);
			expect.soft(await clock(page)).toMatchObject({ state: 'paused', ms: 0, input: 0 });
			await page.keyboard.press('ArrowRight');
			if (kind === 'zoom') {
				await page.waitForFunction(() => Number(document.querySelector('button[data-phase=entering]')?.getAttribute('data-time')) > 0.1);
				await page.keyboard.press('Home');
				await expect(page.locator(button)).toHaveAttribute('data-phase', 'idle');
				expect.soft(await clock(page)).toMatchObject({ state: 'paused', ms: 0, input: 0 });
				await page.keyboard.press('ArrowRight');
			}
			await page.waitForFunction((t) => Number(document.querySelector('button[data-phase=entering]')?.getAttribute('data-time')) >= t, at);
			const before = await clock(page);
			expect(before).toMatchObject({ phase: 'entering', state: 'running' });
			expect(before.ms).toBeGreaterThan(0);
			release();
			await page.waitForFunction((t) => {
				const el = document.querySelector('button[data-phase=entering]');
				return Number(el?.getAttribute('data-time')) >= t && (document.querySelector('video')?.readyState ?? 0) >= 2;
			}, at + 0.25);
			const after = await clock(page);
			expect(after).toMatchObject({ phase: 'entering', state: 'running' });
			expect(after.input).toBeGreaterThan(before.input);
			expect(after.ms).toBeGreaterThan(before.ms);
			expect(after.opacity).toBeGreaterThan(before.opacity);
			await ready(page);
			expect(await clock(page)).toMatchObject({ phase: 'active', state: 'running' });
		} finally {
			release();
		}
	});
}

test('동작 줄이기로 장면이 멈춘 CSS는 영상이 도착해도 재생하지 않는다', async ({ page }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	const release = await delayed(page, 'short');
	try {
		await page.keyboard.press('ArrowRight');
		await expect(page.locator(button).first()).toHaveAttribute('data-phase', 'entering');
		expect(await clock(page)).toMatchObject({ state: 'paused', ms: 0 });
		// 화면은 도착했어도 첫 그리기와 영상의 준비됨은 아직이다.
		await expect(page.locator(button).first()).toHaveAttribute('data-phase', 'active');
		const settled = await page.evaluate(() => Promise.race([
			window.__deck.ready().then(() => true),
			new Promise<boolean>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve(false))))
		]));
		expect(settled).toBe(false);
	} finally {
		release();
	}
	await ready(page);
	expect(await clock(page)).toMatchObject({ phase: 'active', state: 'paused', ms: 0 });
});
