import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { bake, offline, ready } from '../helpers/baked-deck.ts';
import { copyExampleContent, tempDir } from '../helpers/build.ts';
import { addFixtureScene } from '../helpers/content.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// Chrome의 실제 뒤로 가기 캐시 복원도 검사한다.
test.use({ launchOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] } });

const movie = 'bac39c3ff3e1ab9c6f2502e18d691c2cc9ab8eecb92289d23458a8eae15ef449';
const picture = '9a04f0d0027a98b9717c5a27a61fdf16320f3ee550c3dbeb093bc268de8a73dc';
const title = (id: string) => ({ id, scene: 'title', sceneVersion: 1, seed: 1, props: { title: id }, beats: [] });
const part = (id: string, usage: string) => ({
	...title(id), scene: 'media-owner', props: { usage, asset: 'media:' + (usage.endsWith('image') ? picture : movie) }
});
const second = part('second', 'later-play');
const decks = {
	image: [part('first', 'image'), part('second', 'later-image'), title('third'), title('last')],
	detached: [part('first', 'detached'), title('second')],
	'detached-play': [part('first', 'detached-play'), title('second'), title('third')],
	'detached-rapid': [part('first', 'detached-play'), title('second'), part('third', 'image')],
	'late-append': [part('first', 'late-append'), second],
	gesture: [part('first', 'gesture'), second],
	stable: [{ ...part('first', 'stable'), beats: [{ at: 0.2, dur: 600 }] }, second],
	metadata: [part('first', 'metadata'), title('second')],
	neighbors: [part('first', 'neighbor'), part('second', 'neighbor')],
	shared: [part('first', 'play'), title('second'), part('third', 'later-play')],
	later: [title('first'), second, title('third'), title('last')]
};
let content: Awaited<ReturnType<typeof copyExampleContent>>;
let work: Awaited<ReturnType<typeof tempDir>>;
let hub: Hub;
let log: string;
let bytes: number;

test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await copyExampleContent();
	work = await tempDir('ph-media-owner-');
	await addFixtureScene(content.root, 'extra-scenes/media-owner');
	for (const [id, segments] of Object.entries(decks)) await putDeck(content.root, id, deckJson({ id, title: id, segments }));
	bytes = (await stat(join(content.root, 'media/objects', movie.slice(0, 2), movie))).size;
	log = join(work.dir, 'transfers.jsonl');
	await writeFile(log, '');
	hub = await startHub({
		content: content.root, nodeArgs: ['--import', fileURLToPath(new URL('../helpers/media-transfers.ts', import.meta.url))],
		env: { PH_TEST_TRANSFERS: log }
	});
});

test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
	await work?.cleanup();
});

const seek = (page: Page, at: number) => page.evaluate(async (index) => {
	await window.__deck.seek(index);
	await window.__deck.ready();
}, at);
const hold = async (page: Page, hash: string, fail = false) => {
	const waiting = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	await page.route('**/media/' + hash, async (route) => {
		if (route.request().method() === 'GET' && (hash === picture || route.request().resourceType() === 'fetch')) {
			waiting.resolve();
			await release.promise;
			if (fail) return route.fulfill({ status: 404, body: 'gone' });
		}
		await route.continue();
	});
	return { started: waiting.promise, release: release.resolve };
};

for (const mode of ['capture', 'present']) {
	test(`${mode}에서 첫 장면이 그림 주소를 지워도 남은 구간은 같은 본문의 해독을 기다린다`, async ({ page }) => {
		const gate = await hold(page, picture);
		await page.goto(hub.url + '/decks/image/' + mode, { waitUntil: 'domcontentloaded' });
		await gate.started;
		await expect(page.locator('[data-usage="later-image"]')).toBeAttached();
		let ended = false;
		const next = seek(page, 2).finally(() => { ended = true; });
		try {
			await expect(page.locator('[data-usage="image"]')).toHaveCount(0);
			await expect(page.locator('[data-usage="later-image"]')).toBeAttached();
			expect(ended).toBe(false);
		} finally {
			gate.release();
		}
		await next;
		await seek(page, 1);
		expect(await page.locator('[data-usage="later-image"] img').evaluate((el: HTMLImageElement) => el.naturalWidth)).toBeGreaterThan(0);
	});

	for (const id of ['detached', 'late-append']) {
		test(`${mode}의 ${id} 캔버스는 뒤늦게 붙는 영상도 본문 한 번으로 그린다`, async ({ page }, info) => {
			const before = (await readFile(log, 'utf8')).length;
			await page.goto(hub.url + '/decks/' + id + '/' + mode);
			await ready(page);
			const canvas = page.locator('[data-usage="' + id + '"] canvas');
			await expect(canvas).toHaveAttribute('data-drawn', 'yes');
			expect(await canvas.evaluate((el: HTMLCanvasElement) => el.getContext('2d')!.getImageData(0, 0, 1, 1).data[3])).toBe(255);
			if (id === 'detached') await expect(page.locator('video')).toHaveCount(0);
			else {
				await expect(page.locator('video')).toHaveCount(1);
				await seek(page, 1);
				await expect(page.locator('[data-usage="later-play"] canvas')).toHaveAttribute('data-drawn', 'yes');
			}
			const writes = (await readFile(log, 'utf8')).slice(before).split('\n').filter(Boolean)
				.map((row) => JSON.parse(row)).filter((r) => r.method === 'GET' && r.path === '/media/' + movie);
			await info.attach('writes', { body: JSON.stringify(writes), contentType: 'application/json' });
			// WebKit의 0–1 바이트 확인 요청과 별개로 본문 전체를 다시 보내지 않는다.
			expect(writes.filter((r) => r.contentRange !== 'bytes 0-1/' + bytes)).toEqual([
				expect.objectContaining({ bytes, complete: true, status: 206, contentRange: `bytes 0-${bytes - 1}/${bytes}` })
			]);
		});
	}
}

test('캔버스용 분리 영상도 장면을 숨기면 그 시각에서 멈춘다', async ({ page }) => {
	await page.goto(hub.url + '/decks/detached-play/present');
	await ready(page);
	const canvas = page.locator('[data-usage="detached-play"] canvas');
	await expect(canvas).toHaveAttribute('data-play', 'ok');
	const read = () => canvas.evaluate((el: HTMLCanvasElement & { clip: HTMLVideoElement }) => ({
		attached: el.clip.isConnected, paused: el.clip.paused, time: el.clip.currentTime
	}));
	await expect.poll(async () => (await read()).time).toBeGreaterThan(0);
	expect(await read()).toMatchObject({ attached: false, paused: false });
	await page.keyboard.press('ArrowRight');
	await expect(page.locator('[data-usage="detached-play"]')).toHaveAttribute('data-phase', 'idle');
	await ready(page);
	const hidden = await read();
	expect(hidden).toMatchObject({ attached: false, paused: true });
	expect(hidden.time).toBeGreaterThan(0);
	await seek(page, 0);
	await expect(canvas).toHaveAttribute('data-calls', '1');
	expect(await read()).toEqual(hidden);
});

test('연타로 이웃을 벗어나 되돌릴 화면으로 남은 장면의 분리 영상도 숨은 동안 멈춘다', async ({ page }) => {
	const middle = Promise.withResolvers<void>();
	await page.route('**/scenes/title-*.js', async (route) => {
		await middle.promise;
		await route.continue();
	});
	// 도착 장면의 그림을 붙잡아 준비가 끝나지 않게 한다. 그동안 첫 장면은 되돌릴 화면이다.
	const gate = await hold(page, picture);
	try {
		await page.goto(hub.url + '/decks/detached-rapid/present', { waitUntil: 'domcontentloaded' });
		const canvas = page.locator('[data-usage="detached-play"] canvas');
		await expect(canvas).toHaveAttribute('data-play', 'ok');
		const read = () => canvas.evaluate((el: HTMLCanvasElement & { clip: HTMLVideoElement }) => ({
			paused: el.clip.paused, time: el.clip.currentTime
		}));
		await expect.poll(async () => (await read()).time).toBeGreaterThan(0);
		await page.keyboard.press('ArrowRight');
		await page.keyboard.press('ArrowRight');
		await gate.started;
		await expect(page.locator('.ph-stage:not([inert]) [data-usage="image"]')).toBeAttached();
		await expect(page.locator('.ph-stage[inert] [data-usage="detached-play"]')).toHaveAttribute('data-phase', 'idle');
		const hidden = await read();
		expect(hidden.paused).toBe(true);
		await page.waitForTimeout(300);
		expect(await read()).toEqual(hidden);
	} finally {
		middle.resolve();
		gate.release();
	}
});

test('해독 중 첫 장면이 없어졌어도 실제 그림 오류는 앞 구간 id와 함께 캡처로 간다', async ({ page }) => {
	const gate = await hold(page, picture, true);
	await page.goto(hub.url + '/decks/image/capture', { waitUntil: 'domcontentloaded' });
	await gate.started;
	await expect(page.locator('[data-usage="later-image"]')).toBeAttached();
	const next = seek(page, 2);
	await expect(page.locator('[data-usage="image"]')).toHaveCount(0);
	gate.release();
	await expect(next).rejects.toThrow('앞 구간 second(장면 media-owner): 매체를 읽지 못했다');
});

async function playing(page: Page) {
	await expect(page.locator('[data-phase="active"] canvas')).toHaveAttribute('data-play', 'ok');
	const video = page.locator('[data-phase="active"] video');
	const read = () => video.evaluate((el: HTMLVideoElement) => ({
		paused: el.paused, rate: el.playbackRate, muted: el.muted, time: el.currentTime, src: el.currentSrc
	}));
	const first = await read();
	expect(first).toMatchObject({ paused: false, rate: 0.75, muted: true });
	await expect.poll(async () => (await read()).time).not.toBe(first.time);
	return first;
}

test('입력마다 주소를 다시 구해도 같은 구간의 버튼 재생은 다음 자리에서 이어진다', async ({ page }, info) => {
	const before = (await readFile(log, 'utf8')).length;
	await page.goto(hub.url + '/decks/stable/present');
	await ready(page);
	await page.getByRole('button', { name: '재생' }).click();
	const first = await playing(page);
	await page.locator('[data-usage="stable"] video').evaluate((el) => {
		el.addEventListener('emptied', () => el.setAttribute('data-reset', 'yes'));
	});
	await page.getByRole('button', { name: '재생' }).blur();
	await page.keyboard.press('ArrowRight');
	await ready(page);
	await expect(page).toHaveURL(/at=1$/);
	const next = await playing(page);
	expect(next.time).toBeGreaterThan(first.time);
	expect(next.src).toBe(first.src);
	await expect(page.locator('[data-reset]')).toHaveCount(0);
	const writes = (await readFile(log, 'utf8')).slice(before).split('\n').filter(Boolean)
		.map((row) => JSON.parse(row)).filter((r) => r.method === 'GET' && r.path === '/media/' + movie);
	await info.attach('writes', { body: JSON.stringify(writes), contentType: 'application/json' });
	expect(writes).toEqual([expect.objectContaining({ bytes, complete: true, status: 206 })]);
});

test('활성 구간만 즉시 재생해도 이웃의 자동 읽기와 왕복까지 본문은 한 벌이다', async ({ page }, info) => {
	const before = (await readFile(log, 'utf8')).length;
	await page.goto(hub.url + '/decks/neighbors/present');
	await ready(page);
	const first = await playing(page);
	const idle = page.locator('[data-phase="idle"] video');
	await expect(page.locator('[data-phase="active"] canvas')).toHaveAttribute('data-calls', '1');
	await expect(page.locator('[data-phase="idle"] canvas')).not.toHaveAttribute('data-calls');
	expect(await idle.evaluate((video: HTMLVideoElement) => ({
		paused: video.paused, time: video.currentTime, src: video.currentSrc, loaded: video.readyState >= 2
	}))).toEqual({ paused: true, time: 0, src: first.src, loaded: true });
	for (const at of [1, 0]) {
		await seek(page, at);
		expect((await playing(page)).src).toBe(first.src);
		await expect(idle).toHaveJSProperty('paused', true);
	}
	const writes = (await readFile(log, 'utf8')).slice(before).split('\n').filter(Boolean)
		.map((row) => JSON.parse(row)).filter((r) => r.method === 'GET' && r.path === '/media/' + movie);
	await info.attach('writes', { body: JSON.stringify(writes), contentType: 'application/json' });
	expect(writes).toEqual([expect.objectContaining({
		bytes, complete: true, status: 206, contentRange: `bytes 0-${bytes - 1}/${bytes}`
	})]);
});

test('공유 첫 후보가 깨져도 재생을 요청한 장면에 실제 영상 오류가 전해진다', async ({ page }) => {
	await page.route('**/media/' + movie, (route) => {
		const head = route.request().method() === 'HEAD';
		return route.fulfill({
			status: head ? 200 : 206,
			headers: { 'content-type': 'video/mp4', 'content-length': '4', ...(head ? {} : { 'content-range': 'bytes 0-3/4' }) },
			body: head ? '' : 'oops'
		});
	});
	await page.goto(hub.url + '/decks/neighbors/present');
	await ready(page);
	expect(await page.locator('video').evaluateAll((clips) => clips.map((v) => v instanceof HTMLVideoElement && !!v.error))).toEqual([true, true]);
});

for (const id of ['metadata', 'shared']) {
	test(`${id} 장면이 한 번만 요청한 재생을 주소 선택이 끊지 않는다`, async ({ page }) => {
		await page.goto(hub.url + '/decks/' + id + '/present');
		await ready(page);
		await playing(page);
	});
}

for (const id of ['gesture', 'later']) {
	test(`별도 전송보다 먼저 시작한 ${id} 재생이 중단되거나 처음으로 돌아가지 않는다`, async ({ page }) => {
		const gate = await hold(page, movie);
		await page.goto(hub.url + '/decks/' + id + '/present', { waitUntil: 'domcontentloaded' });
		await gate.started;
		let before;
		try {
			if (id === 'gesture') await page.getByRole('button', { name: '재생' }).click();
			else await page.keyboard.press('ArrowRight');
			before = await playing(page);
		} finally {
			gate.release();
		}
		await ready(page);
		const after = await playing(page);
		expect(after.src).toBe(before.src);
		expect(after.time).toBeGreaterThanOrEqual(before.time);
	});
}

for (const mode of ['inline', 'folder'] as const) {
	test(`구운 ${mode}에서 캔버스와 다음 장면이 캐시 복원 뒤에도 영상을 읽는다`, async ({ page }) => {
		test.setTimeout(90_000);
		const baked = await bake(work.dir, 'late-append', mode, content.root);
		const check = await offline(page, baked);
		await page.evaluate(() => {
			window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
			window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
		});
		await seek(page, 1);
		await playing(page);
		check();
	});
}

test.describe('브라우저의 실제 뒤로 가기 캐시', () => {
	for (const mode of ['present', 'capture']) {
		test(`${mode} 복원 뒤 다음 영상이 재생된다`, async ({ page, browserName }) => {
			await page.addInitScript(() => {
				window.addEventListener('pageshow', (event) => { document.documentElement.dataset.restored = String(event.persisted); });
			});
			await page.goto(hub.url + '/decks/later/' + mode);
			await ready(page);
			await page.goto(hub.url + '/decks.json');
			await page.goBack({ waitUntil: 'commit' });
			await page.waitForFunction(() => !!window.__deck && !!document.documentElement.dataset.restored);
			if (browserName === 'chromium') await expect(page.locator('html')).toHaveAttribute('data-restored', 'true');
			await seek(page, 1);
			await playing(page);
		});
	}
});
