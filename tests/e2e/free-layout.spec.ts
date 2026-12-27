/** The actual free-layout scene through the hub, capture window, and offline exports. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { repaintInPage } from '../../src/platform/capture-browser.server.ts';
import { createBakeVerifier } from '../../src/slices/capture/index.server.ts';
import { runAutoBake } from '../../src/slices/stage-build/index.server.ts';
import {
	ARRIVALS, IMAGE_ALT, MEDIA_MISSING, ORIGINAL_SHA, SCENE, SOURCE, SUBJECT, TITLE, VIDEO_SHA, writeLayoutDecks
} from '../fixtures/free-layout/decks.ts';
import { HUB, tempDir } from '../helpers/build.ts';
import { matchVideoColor } from '../helpers/color.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { run } from '../helpers/hub-commands.ts';
import { drawPdf, pixelDifference, readPdf } from '../helpers/pdf.ts';
import { pixelChange, sampleRgb } from '../helpers/png.ts';
import { sceneSite } from '../helpers/scene-screen.ts';

let work: Awaited<ReturnType<typeof tempDir>>;
let content: string;
let cache: string;
let hub: Hub;
let transferLog: string;

test.beforeAll(async () => {
	test.setTimeout(90_000);
	work = await tempDir('ph-free-layout-');
	content = join(work.dir, 'content');
	cache = join(work.dir, 'cache');
	await mkdir(content);
	await writeLayoutDecks(content);
	transferLog = join(work.dir, 'transfers.jsonl');
	await writeFile(transferLog, '');
	hub = await startHub({
		content, cacheDir: cache, nodeArgs: ['--import', join(HUB, 'tests/helpers/media-transfers.ts')],
		env: { PH_TEST_TRANSFERS: transferLog }
	});
});

test.afterAll(async () => {
	try {
		await hub?.close();
	} finally {
		await work?.cleanup();
	}
});

/** Opens an actual player document, and makes HTTP rejection visible before touching the capture window. */
async function open(page: Page, path: string): Promise<void> {
	const response = await page.goto(hub.url + path);
	if (response?.ok() !== true) expect(response?.status(), path).toBe(200);
	await page.waitForFunction(() => typeof window.__deck === 'object');
}

/** A stop has both reached the stage and finished media preparation. */
async function seek(page: Page, at: number): Promise<void> {
	await page.evaluate(async (stop) => {
		await window.__deck.seek(stop);
		await window.__deck.ready();
	}, at);
}

/** Adjacent preloaded segments cannot satisfy assertions about the active stage. */
const stageOf = (page: Page): Locator => page.locator('.ph-stage:not([inert])');

/** Checks which authored items are visible at a stop of either segment. */
async function expectLayout(page: Page, revealed: number, number: number): Promise<void> {
	const stage = stageOf(page);
	await expect(stage.getByText(TITLE, { exact: true })).toBeVisible();
	await expect(stage.getByRole('img', { name: IMAGE_ALT, exact: true })).toBeVisible();
	await expect(stage.locator('.ph-page-number')).toHaveText(String(number));
	await expect(stage.locator('.ph-page-source')).toHaveText(SOURCE);
	for (const [i, text] of ARRIVALS.entries()) {
		const label = stage.getByText(text, { exact: true });
		if (i < revealed) await expect(label).toBeVisible();
		else await expect(label).toBeHidden();
	}
	await expect(stage.locator('video:visible')).toHaveCount(revealed >= 2 ? 1 : 0);
}

/** Captures a settled frame after the same compositor refresh used by the bake verifier. */
async function snapshot(page: Page): Promise<Buffer> {
	await page.evaluate(repaintInPage);
	return page.screenshot();
}

/** Samples interior pixels so the color oracle does not depend on antialiasing at box edges. */
function expectLayering(png: Buffer, revealed: number): void {
	const background = [255, 255, 255];
	const rectangle = [0, 114, 178];
	const ellipse = [24, 24, 27];
	const { data, width } = PNG.sync.read(png);
	const colorAt = (x: number, y: number) => {
		const at = (y * width + x) * 4;
		return [...data.subarray(at, at + 3)];
	};
	expect(colorAt(1210, 613), 'rotated rectangle extends above its original bounds').toEqual(revealed ? rectangle : background);
	expect(colorAt(1175, 650), 'rectangle vacates its original horizontal extent').toEqual(background);
	expect(colorAt(1210, 650), 'later ellipse covers the rectangle at their shared center').toEqual(
		revealed >= 2 ? ellipse : revealed ? rectangle : background
	);
	expect(colorAt(1193, 633), 'upper left of the ellipse bounds is outside its fill').toEqual(background);
}

for (const height of [720, 800] as const) {
	test(`1280×${height} uses each segment’s beat numbers and reproduces the same frames on rewind`, async ({ page }, info) => {
		info.setTimeout(60_000);
		await page.setViewportSize({ width: 1280, height });
		await open(page, `/decks/layout-${height}/capture`);
		await page.evaluate(() => window.__deck.ready());
		expect(await page.evaluate(() => window.__deck.stops())).toBe(8);
		const frames = new Map<number, Buffer>();
		for (const at of [0, 2, 4, 7, 5, 1, 3, 6, 2, 4, 0]) {
			await seek(page, at);
			const revealed = at % 4;
			await expectLayout(page, revealed, at < 4 ? 1 : 2);
			const image = stageOf(page).getByRole('img', { name: IMAGE_ALT });
			expect(await image.boundingBox()).toEqual({ x: 80, y: 223, width: 742, height: 373 });
			expect(await image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
			const png = await snapshot(page);
			expectLayering(png, revealed);
			const previous = frames.get(at);
			if (previous) expect(pixelChange(previous, png), `return to stop ${at}`).toEqual({ pixels: 0, channel: 0 });
			else frames.set(at, png);
		}

		const path = `/decks/layout-${height}/present`;
		await open(page, path + '#s=0123456789abcdef0123456789abcdef&at=2');
		await page.evaluate(() => window.__deck.ready());
		await expectLayout(page, 2, 1);
		await page.keyboard.press('ArrowLeft');
		await expect(page).toHaveURL(/&at=1$/);
		await page.evaluate(() => window.__deck.ready());
		await expectLayout(page, 1, 1);
		await page.keyboard.press('ArrowRight');
		await expect(page).toHaveURL(/&at=2$/);
		await page.evaluate(() => window.__deck.ready());
		await expectLayout(page, 2, 1);
	});
}

/** The layout decks as a content copy. The scene screen opens an experiment that branches from it. */
async function layoutContent() {
	const copy = await tempDir('ph-free-layout-scene-');
	const root = join(copy.dir, 'content');
	await mkdir(root);
	await writeLayoutDecks(root);
	return { root, cleanup: copy.cleanup };
}

test('the hub scene preview uses its authored arrival defaults', async ({ page }) => {
	test.setTimeout(90_000);
	const site = await sceneSite({ copy: layoutContent });
	try {
		await page.goto(site.url + '/scenes');
		const item = page.getByRole('button', { name: /자유 배치.*free-layout/ });
		await expect(item.locator('[data-scene-key]')).toHaveText(SCENE);
		await item.click();
		const player = page.getByTestId('scene-player');
		await expect(player).toHaveAttribute('data-mounted', SCENE);
		const frame = player.contentFrame();
		await expect(frame.getByText(TITLE, { exact: true })).toBeVisible();
		await expect(frame.getByRole('img', { name: IMAGE_ALT, exact: true })).toBeVisible();
		for (const text of ARRIVALS) await expect(frame.getByText(text, { exact: true })).toBeHidden();
		await expect(frame.locator('video:visible')).toHaveCount(0);
	} finally {
		await site.close();
	}
});

/** Hash the bytes selected by the decoder. A shared Blob URL has no content hash in its name. */
async function expectVideoBytes(video: Locator, sha: string): Promise<number> {
	const original = await readFile(join(content, 'media/objects', sha.slice(0, 2), sha));
	expect(createHash('sha256').update(original).digest('hex')).toBe(sha);
	const actual = await video.evaluate(async (el: HTMLVideoElement) => {
		const response = await fetch(el.currentSrc);
		const bytes = await response.arrayBuffer();
		const digest = await crypto.subtle.digest('SHA-256', bytes);
		return { size: bytes.byteLength, sha: Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('') };
	});
	expect(actual).toEqual({ size: original.length, sha });
	return original.length;
}

test('seek paints the authored video frame and rewinding below its beat stops playback', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 720 });
	await open(page, '/decks/layout-720/capture');
	await seek(page, 2);
	const video = stageOf(page).locator('video:visible');
	expect(await video.evaluate((el: HTMLVideoElement) => ({
		time: el.currentTime, muted: el.muted, paused: el.paused
	}))).toEqual({ time: 2.5, muted: true, paused: true });
	await expectVideoBytes(video, VIDEO_SHA);
	expect(matchVideoColor(sampleRgb(await snapshot(page), { x: 870, y: 455, w: 230, h: 100 }))).toMatchObject({ color: 'blue' });

	const paused = await video.evaluate(async (el: HTMLVideoElement) => {
		await el.play();
		if (el.paused) throw new Error('video did not start before rewind');
		await window.__deck.seek(1);
		await window.__deck.ready();
		return { paused: el.paused, time: el.currentTime };
	});
	expect(paused).toEqual({ paused: true, time: 0 });
	await expectLayout(page, 1, 1);

	await seek(page, 2);
	expect(await video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBe(2.5);
	expect(matchVideoColor(sampleRgb(await snapshot(page), { x: 870, y: 455, w: 230, h: 100 }))).toMatchObject({ color: 'blue' });
});

test('presentation keeps the video visible and playing after the first frame of a later beat', async ({ page }) => {
	await open(page, '/decks/layout-720/present');
	await seek(page, 1);
	await page.keyboard.press('ArrowRight');
	const frames = await stageOf(page).locator('video').evaluate(async (el: HTMLVideoElement) => {
		const samples: { visible: boolean; time: number; muted: boolean; seeking: boolean; seeks: number; flows: boolean }[] = [];
		let seeks = 0;
		el.addEventListener('seeking', () => { seeks += 1; });
		const until = performance.now() + 10_000;
		// 바쁜 기기에서는 재생을 시작한 뒤에도 시각이 얼마 동안 그대로다. 열두 프레임을 보고, 재생으로 시각이 흐른 프레임이 나올 때까지 더 본다.
		// 장면은 영상이 어긋나면 시각을 직접 맞추므로, 탐색으로 건너뛴 것은 흐른 것으로 세지 않는다
		while (performance.now() < until && (samples.length < 12 || !samples.at(-1)?.flows)) {
			await new Promise(requestAnimationFrame);
			const style = getComputedStyle(el);
			const visible = el.getClientRects().length > 0 && style.visibility === 'visible' && style.opacity !== '0';
			const before = samples.at(-1);
			const now = { visible, time: el.currentTime, muted: el.muted, seeking: el.seeking, seeks };
			const flows = before !== undefined && !el.paused && !before.seeking && !now.seeking && before.seeks === seeks && now.time > before.time;
			if (visible || before) samples.push({ ...now, flows });
		}
		return samples;
	});
	expect(frames.length).toBeGreaterThanOrEqual(12);
	expect(frames[0].time).toBeGreaterThanOrEqual(2.5);
	expect(frames.every((frame) => frame.visible && frame.muted)).toBe(true);
	expect(frames.at(-1)?.flows).toBe(true);
});

test('presentation reveals the sought frame on entry and re-entry, including a cancelled seek', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 720 });
	await open(page, '/decks/layout-720/present');
	for (const cancel of [false, true]) {
		await seek(page, 1);
		const video = stageOf(page).locator('video');
		const frames = await video.evaluate(async (el: HTMLVideoElement, interrupt) => {
			if (interrupt) {
				const seeking = new Promise<void>((resolve) => el.addEventListener('seeking', () => resolve(), { once: true }));
				await window.__deck.seek(2);
				await seeking;
				await window.__deck.seek(1);
			}
			const seen: number[] = [];
			const sample = () => {
				const style = getComputedStyle(el);
				if (el.getClientRects().length && style.visibility === 'visible' && style.opacity !== '0') seen.push(el.currentTime);
			};
			await window.__deck.seek(2);
			let handle = 0;
			const watch = () => {
				sample();
				handle = requestAnimationFrame(watch);
			};
			watch();
			try {
				await window.__deck.ready();
			} finally {
				cancelAnimationFrame(handle);
			}
			sample();
			return { times: [...new Set(seen)], paused: el.paused, muted: el.muted, seeking: el.seeking };
		}, cancel);
		expect(frames).toEqual({ times: [2.5], paused: true, muted: true, seeking: false });
		expect(matchVideoColor(sampleRgb(await page.screenshot(), { x: 870, y: 455, w: 230, h: 100 }))).toMatchObject({ color: 'blue' });
	}
});

test('presentation replaces a failed first seek without exposing the frame at zero', async ({ page }) => {
	await open(page, '/decks/layout-720/present');
	await seek(page, 1);
	const hidden = await stageOf(page).locator('video').evaluate(async (el: HTMLVideoElement) => {
		let concealed = false;
		el.addEventListener('seeking', () => {
			const style = getComputedStyle(el);
			concealed = style.opacity === '0' || style.visibility === 'hidden';
			el.src = 'data:video/mp4;base64,AA==';
		}, { once: true });
		await window.__deck.seek(2);
		await window.__deck.ready();
		return concealed;
	});
	expect(hidden).toBe(true);
	await expect(stageOf(page).locator('[data-media-unread]')).toBeVisible();
});

for (const [id, time] of [['layout-720', 3.5], ['layout-pdf', 1.5]] as const) {
	test(`${id} rapid seeks wait for the last decoded frame even when only progress changes`, async ({ page }) => {
		await open(page, `/decks/${id}/capture`);
		for (const path of [[6, 7], [7, 6], [6, 4, 7, 6]]) {
			await seek(page, 4);
			const frame = await page.evaluate(async (stops) => {
				for (const stop of stops) await window.__deck.seek(stop);
				await window.__deck.ready();
				// Read in the same turn as ready. A locator or screenshot could let late painting catch up.
				const stage = document.querySelector('.ph-stage:not([inert])');
				const video = stage?.querySelector('video');
				const canvas = stage?.querySelector('canvas');
				if (!video || !canvas) throw new Error('Missing active video or canvas');
				const reference = document.createElement('canvas');
				reference.width = video.videoWidth;
				reference.height = video.videoHeight;
				// Convert colors on the same path as the scene. Default canvases differ from it by one level.
				const context = reference.getContext('2d', { willReadFrequently: true });
				if (!context) throw new Error('Missing frame context');
				context.drawImage(video, 0, 0);
				const pixels = context.getImageData(0, 0, reference.width, reference.height).data;
				const actual = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data;
				return {
					time: video.currentTime, paused: video.paused, muted: video.muted, seeking: video.seeking,
					native: canvas.width === video.videoWidth && canvas.height === video.videoHeight,
					opaque: actual?.[3], matches: pixels.every((value, i) => actual?.[i] === value)
				};
			}, path);
			expect(frame, path.join('-')).toEqual({ time, paused: true, muted: true, seeking: false, native: true, opaque: 255, matches: true });
		}
	});
}

for (const count of [2, 4]) {
	test(`queued copies of the same video in ${count} boxes share one complete transfer`, async ({ page }, info) => {
		const failures: string[] = [];
		page.on('requestfailed', (request) => {
			if (request.url().endsWith('/media/' + ORIGINAL_SHA)) failures.push(request.failure()?.errorText ?? request.url());
		});
		const before = (await readFile(transferLog, 'utf8')).length;
		await open(page, '/decks/repeat-' + count + '/capture');
		await page.evaluate(() => window.__deck.ready());
		await seek(page, 2);
		const videos = stageOf(page).locator('video');
		const sources = await videos.evaluateAll((elements) => elements.map((el) => {
			if (!(el instanceof HTMLVideoElement)) throw new Error('Missing video');
			return { src: el.currentSrc, time: el.currentTime, muted: el.muted, paused: el.paused, seeking: el.seeking };
		}));
		const sent = (await readFile(transferLog, 'utf8')).slice(before).split('\n').filter(Boolean)
			.map((line) => JSON.parse(line)).filter((item) => item.path === '/media/' + ORIGINAL_SHA);
		await info.attach('transfers', { body: JSON.stringify({ failures, sent, sources }), contentType: 'application/json' });
		expect(failures).toEqual([]);
		const src = sources[0]?.src;
		expect(src).toMatch(/^blob:/);
		expect(sources).toEqual(Array.from({ length: count }, () => ({ src, time: 0.5, muted: true, paused: true, seeking: false })));
		const bytes = await expectVideoBytes(videos.first(), ORIGINAL_SHA);
		expect(sent).toEqual([
			expect.objectContaining({ method: 'HEAD', status: 200, complete: true, bytes: 0 }),
			expect.objectContaining({ method: 'GET', status: 206, complete: true, bytes, contentRange: `bytes 0-${bytes - 1}/${bytes}` })
		]);
	});
}

test('capture paints the layout together when the image arrives after the text', async ({ page }) => {
	const release = Promise.withResolvers<void>();
	await page.route('**/media/*', async (route) => {
		if (route.request().resourceType() === 'image') await release.promise;
		await route.continue();
	});
	const stage = stageOf(page);
	try {
		await page.goto(hub.url + '/decks/layout-pdf/capture', { waitUntil: 'domcontentloaded' });
		await stage.locator('img').waitFor({ state: 'attached' });
		await expect(stage.locator('h1')).toHaveText(TITLE);
		expect(await stage.locator('h1').isVisible()).toBe(false);
	} finally {
		release.resolve();
	}
	await seek(page, 0);
	await expectLayout(page, 0, 1);
	const before = await page.screenshot();
	const change = pixelChange(before, await snapshot(page));
	expect(change.pixels).toBeLessThanOrEqual(128);
	expect(change.channel).toBeLessThanOrEqual(4);
});

// Capture draws the video frame on a canvas and presentation shows the video itself, so check both.
for (const mode of ['capture', 'present'] as const) {
	test(`${mode} shows what lies behind the transparent pixels and empty bands of media`, async ({ page }) => {
		await page.setViewportSize({ width: 1280, height: 720 });
		await open(page, '/decks/see-through/' + mode);
		await page.evaluate(() => window.__deck.ready());
		const png = await snapshot(page);
		const behind = [0, 114, 178];
		expect(sampleRgb(png, { x: 350, y: 200, w: 100, h: 100 }), 'opaque half of the picture').toEqual(SUBJECT);
		expect(sampleRgb(png, { x: 150, y: 200, w: 100, h: 100 }), 'transparent half of the picture').toEqual(behind);
		expect(sampleRgb(png, { x: 250, y: 110, w: 100, h: 20 }), 'band above the picture').toEqual(behind);
		expect(matchVideoColor(sampleRgb(png, { x: 850, y: 250, w: 100, h: 100 })).color, 'video frame').not.toBe('other');
		expect(sampleRgb(png, { x: 850, y: 110, w: 100, h: 40 }), 'band above the video').toEqual(behind);
	});
}

test('missing image rejects capture and leaves a placeholder in presentation', async ({ page }) => {
	await open(page, '/decks/missing-image/capture');
	const failure = await page.evaluate(() => window.__deck.ready().then(
		() => null, (error: Error) => ({ name: error.name, message: error.message })
	));
	expect(failure).toEqual({ name: 'ready-failed', message: expect.stringContaining('매체를 읽지 못했다') });
	await open(page, '/decks/missing-image/present');
	await page.evaluate(() => window.__deck.ready());
	await expect(stageOf(page).getByText(TITLE, { exact: true })).toBeVisible();
	const placeholder = stageOf(page).locator('[data-media-unread]');
	await expect(placeholder).toBeVisible();
	await expect(placeholder, 'only an unread medium is filled with the surface color').toHaveCSS('background-color', 'rgb(244, 244, 245)');
	const missing = await page.request.get(hub.url + '/media/' + MEDIA_MISSING);
	expect(missing.status()).toBe(404);
});

test('a video request aborted without a replacement rejects even the hidden first stop', async ({ page }) => {
	await page.route('**/media/' + VIDEO_SHA, (route) => route.abort('aborted'));
	await open(page, '/decks/layout-720/capture');
	const failure = await page.evaluate(() => window.__deck.ready().then(
		() => null, (error: Error) => ({ name: error.name, message: error.message })
	));
	expect(failure).toEqual({ name: 'ready-failed', message: expect.stringContaining('매체를 읽지 못했다') });
});

for (const [from, ...stops] of [[2, 3], [4, 6, 7], [4, 7, 6]] as const) {
	test(`a native decoder error during video seek ${[from, ...stops].join('-')} rejects capture readiness`, async ({ page }) => {
		await open(page, '/decks/layout-720/capture');
		await seek(page, from);
		const video = stageOf(page).locator(from === 2 ? 'video:visible' : 'video');
		const failure = await video.evaluate(async (el: HTMLVideoElement, path) => {
			// Hand corrupt bytes to the real decoder only after the stage starts seeking.
			let seekStarted = false;
			el.addEventListener('seeking', () => {
				seekStarted = true;
				el.src = 'data:video/mp4;base64,AA==';
			}, { once: true });
			try {
				for (const stop of path) await window.__deck.seek(stop);
				await window.__deck.ready();
				return null;
			} catch (error) {
				if (!(error instanceof Error)) throw error;
				return { seekStarted, name: error.name, message: error.message };
			}
		}, stops);
		expect(failure).toEqual({ seekStarted: true, name: 'ready-failed', message: expect.stringContaining('매체를 읽지 못했다') });
	});
}

test('invalid image width reports the offending box field', async ({ page }) => {
	await open(page, '/decks/invalid-box/capture');
	const failure = await page.evaluate(() => window.__deck.ready().then(
		() => null, (error: Error) => ({ name: error.name, message: error.message })
	));
	expect(failure).toEqual({ name: 'deck-rejected', message: expect.stringContaining('/segments/0/props/boxes/3/width') });
});

// Exercise the full-size MP4 (concurrent range requests) and the saturated seek probe (print color).
for (const id of ['layout-pdf', 'layout-720']) {
	test(`${id} hub, inline HTML, and extracted ZIP paint identical frames at every stop`, async ({ browserName }, info) => {
		info.setTimeout(100_000);
		if (browserName === 'firefox') throw new Error('capture engine unavailable');
		const dir = join(work.dir, 'baked-' + id);
		await mkdir(dir);
		const built = await runAutoBake({ hubRoot: HUB, contentRoot: content, cacheDir: cache, stagingDir: dir, id });
		expect(built.ok, JSON.stringify(built)).toBe(true);
		const segmentIds = ['whole', 'whole', 'whole', 'whole', 'slice', 'slice', 'slice', 'slice'];
		const verifier = createBakeVerifier(browserName);
		try {
			const report = await verifier.compare({
				url: hub.url + `/decks/${id}/capture`,
				htmlPath: join(dir, 'deck.html'),
				zipPath: join(dir, 'deck.zip'),
				diagnosticsDir: info.outputPath('bake-differences'),
				canvas: { w: 1280, h: 720 }, segmentIds
			});
			await writeFile(info.outputPath('layout-bake.json'), JSON.stringify(report, null, 2));
			expect(report.failures).toEqual([]);
			expect(report.ok).toBe(true);
			expect(report.checks.filter((item) => item.phase === 'compare')).toHaveLength(segmentIds.length * 2);
		} finally {
			await verifier.close();
		}
	});

	test(`${id} PDF keeps the arrival, revealed shape, and sought video frame on their own pages`, async ({ page, browserName }, info) => {
		info.setTimeout(120_000);
		const out = join(work.dir, id + '.pdf');
		const printed = await run(process.execPath, [
			'build/pdf.js', id, '--content', content, '--out', out, '--engine', browserName
		], HUB);
		expect(printed.code, printed.output).toBe(0);
		const bytes = new Uint8Array(await readFile(out));
		const pdf = await readPdf(bytes);
		expect(pdf.title).toBe(TITLE);
		expect(pdf.pages.map(({ width, height }) => [width, height])).toEqual(Array.from({ length: 8 }, () => [960, 540]));
		const drawn = await drawPdf(page, bytes, 4 / 3);
		await page.setViewportSize({ width: 1280, height: 720 });
		await open(page, `/decks/${id}/capture`);
		const differences = [];
		for (const [at, png] of drawn.entries()) {
			await seek(page, at);
			expectLayering(png, at % 4);
			const change = pixelDifference(png, await snapshot(page), 48, 96);
			differences.push({ at, ...change });
		}
		await writeFile(info.outputPath('layout-pdf.json'), JSON.stringify(differences, null, 2));
		for (const { at, luma, color, area, shift } of differences) {
			expect(luma, `page ${at + 1} luminance`).toBeLessThanOrEqual(0.001);
			expect(color, `page ${at + 1} channel`).toBeLessThanOrEqual(0.001);
			expect(area, `page ${at + 1} tile mean`).toBeLessThanOrEqual(16);
			expect(shift, `page ${at + 1} image mean`).toBeLessThanOrEqual(3);
		}
	});
}
