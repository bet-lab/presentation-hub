import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { repaintInPage } from '../../src/platform/capture-browser.server.ts';
import { captureMedia } from '../../src/platform/capture-server.server.ts';
import { createThumbnails } from '../../src/slices/capture/index.server.ts';
import { scanScenes } from '../../src/slices/scene-catalog/index.server.ts';
import { buildGeneration, thumbnailSource } from '../../src/slices/stage-build/index.server.ts';
import { HUB, listFiles, quietLog, tempDir } from '../helpers/build.ts';
import { install } from '../helpers/content.ts';
import { contentRepo } from '../helpers/content-repo.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub } from '../helpers/hub.ts';
import { overflowsOf } from '../helpers/overflow.ts';
import { diagram, emptyContent, specimenPorts } from '../helpers/specimen.ts';
import { HUB_THEME_CONTRACT, themeCss } from '../helpers/theme.ts';

const specimen = '/themes/specimen';
const candidates = ['paper-register', 'night-field'];
const active = '.ph-stage:not([inert]) .ph-theme';
const pixels = (bytes: Buffer) => createHash('sha256').update(PNG.sync.read(bytes).data).digest('hex');

async function seek(page: Page, index: number) {
	await page.evaluate(async (at) => {
		await window.__deck.seek(at);
		await window.__deck.ready();
	}, index);
}

async function picture(page: Page) {
	await page.evaluate(repaintInPage);
	return pixels(await page.screenshot());
}

async function stops(page: Page, base: string, height = 720) {
	const response = await page.request.get(base + '/stops?height=' + height);
	expect(response.status()).toBe(200);
	expect(response.headers()['cache-control']).toBe('no-store');
	const data: { stops: number; input: string; generation: string; title: string; canvas: { w: number; h: number } } = await response.json();
	const query = new URLSearchParams({ height: String(height), generation: data.generation, comparison: data.input });
	return { ...data, query };
}

async function open(page: Page, base: string, query: URLSearchParams) {
	const response = await page.goto(base + '/capture?' + query);
	expect(response?.status()).toBe(200);
	await page.evaluate(() => window.__deck.ready());
}

async function thumbnail(page: Page, base: string, at: number, query: URLSearchParams) {
	const response = await page.request.get(base + '/thumbnails/' + at + '?' + query);
	expect(response.status()).toBe(200);
	const bytes = await response.body();
	const { width, height } = PNG.sync.read(bytes);
	return {
		pixels: pixels(bytes), width, height, tag: response.headers().etag,
		cache: response.headers()['x-thumbnail-cache'], engine: response.headers()['x-thumbnail-engine']
	};
}

/** 표지 제목의 글꼴 영역은 줄 높이보다 클 수 있어 상자 대신 실제로 글을 자르는 경계와 대조한다. */
const clippedCover = (page: Page) => page.locator(active + ' h1').evaluate((heading) => {
	const range = document.createRange();
	range.selectNodeContents(heading);
	const text = range.getBoundingClientRect();
	const clipped: string[] = [];
	for (let el: Element | null = heading; el; el = el.parentElement) {
		const { overflowX, overflowY } = getComputedStyle(el);
		const box = el.getBoundingClientRect();
		if (overflowX !== 'visible' && (text.left < box.left || text.right > box.right)) clipped.push(el.tagName + ' 가로');
		if (overflowY !== 'visible' && (text.top < box.top || text.bottom > box.bottom)) clipped.push(el.tagName + ' 세로');
	}
	return clipped;
});

test('두 후보를 두 비율로 열어 쪽 틀과 배치·차트를 읽고 같은 문서에서 되감는다', async ({ page }) => {
	test.setTimeout(90_000);
	const stage = page.locator(active);
	const covers = new Set<string>();
	const failures: string[] = [];
	page.on('pageerror', (e) => failures.push(e.message));
	for (const height of [720, 800]) {
		await page.setViewportSize({ width: 1280, height });
		const { query, ...meta } = await stops(page, specimen, height);
		expect(meta).toMatchObject({ title: '테마 견본 덱', canvas: { w: 1280, h: height }, stops: 14 });
		for (const theme of candidates) {
			query.set('theme', theme);
			await open(page, specimen, query);
			expect(await page.evaluate(() => window.__deck.stops())).toBe(meta.stops);
			await expect(stage).toHaveAttribute('data-theme', theme);
			await expect(stage.locator('.ph-page-frame')).toHaveCount(0);
			const token = (name: string) => stage.evaluate((root, key) => getComputedStyle(root).getPropertyValue(key).trim(), name);
			// 계산식으로 적은 크기는 브라우저가 셈한 px 로 읽는다
			const size = (name: string) => stage.evaluate((root, key) => {
				const probe = root.appendChild(document.createElement('i'));
				probe.style.fontSize = `var(${key})`;
				const px = getComputedStyle(probe).fontSize;
				probe.remove();
				return px;
			}, name);
			await expect(stage.locator('h1')).toHaveCSS('text-align', await token('--layout-title-align'));
			expect(await clippedCover(page), theme + ' 표지').toEqual([]);
			// 두 단과 계열 색을 쓰는 기본 장면에서는 이 두 토큰의 전달까지만 확인한다.
			expect(await token('--layout-columns')).toBe(theme === 'paper-register' ? '12' : '8');
			expect(await token('--chart-highlight-color')).toBe(theme === 'paper-register' ? '#953427' : '#b3f3a9');
			covers.add(await picture(page));
			for (let at = 1; at < meta.stops; at++) {
				await seek(page, at);
				expect(await overflowsOf(page.mainFrame(), height), theme + ' ' + at).toEqual([]);
				await expect(stage.locator('.ph-page-number')).toHaveText(String(at < 5 ? at + 1 : at < 8 ? 6 : at < 12 ? at - 1 : 11));
				const source = stage.locator('.ph-page-source');
				await expect(source).not.toBeEmpty();
				await expect(source).toHaveCSS('bottom', await token('--layout-source-bottom'));
				await expect(source).toHaveCSS('font-size', await token('--layout-source-font-size'));
				await expect(source).toHaveCSS('text-align', await token('--layout-source-align'));
				if (at === 1) {
					await expect(stage.locator('.columns')).toHaveCSS('column-gap', await token('--layout-column-gap'));
					expect(await stage.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(964);
				}
				if (at === 2) {
					await expect(stage.locator('.big-number')).toHaveCSS('padding-left', await token('--layout-margin-left'));
					await expect(stage.locator('.value')).toHaveCSS('font-size', await token('--font-number-huge'));
				}
				if (at === 3 || at === 4) {
					await expect(stage.locator('.chart')).toHaveCSS('padding-top', await token('--layout-title-top'));
					await expect(stage.locator('.axis')).toHaveCSS('stroke-width', await token('--chart-axis-width'));
					await expect(stage.locator('.grid').first()).toHaveCSS('stroke-width', await token('--chart-grid-width'));
					await expect(stage.locator('.tick').first()).toHaveCSS('font-size', await size('--chart-tick-font-size'));
					await expect(stage.locator('.category').first()).toHaveCSS('font-size', await size(at === 3 ? '--chart-label-font-size' : '--chart-tick-font-size'));
					// 축 이름, 눈금, 범례의 차례로 조금씩 작다
					const ladder = await Promise.all(['--chart-label-font-size', '--chart-tick-font-size', '--chart-legend-font-size'].map(async (name) => Number.parseFloat(await size(name))));
					expect(ladder).toEqual([22, 20, 18]);
					await expect(stage.locator('.legend li').first()).toHaveCSS('font-size', '18px');
					await expect(stage.locator('.figure')).toHaveCSS('font-variant-numeric', await token('--chart-font-variant-numeric'));
					await expect(stage.locator(at === 3 ? '.bar' : '.segment')).toHaveCount(at === 3 ? 24 : 10);
					const series = await stage.locator('.swatch').evaluateAll((items) => items.map((el) => getComputedStyle(el).backgroundColor));
					expect(new Set(series).size).toBe(at === 3 ? 6 : 2);
				}
			}
			await seek(page, 7);
			const last = await picture(page);
			await seek(page, 5);
			expect(await picture(page)).not.toBe(last);
			await seek(page, 7);
			expect(await picture(page)).toBe(last);
			await seek(page, 0);
			await expect(stage.locator('.ph-page-frame')).toHaveCount(0);
		}
	}
	expect(covers.size).toBe(4);
	expect(failures).toEqual([]);
});

test('기본 테마와 두 후보의 한국어·영어 견본이 두 비율에서 넘치지 않는다', async ({ page }) => {
	test.setTimeout(150_000);
	for (const height of [720, 800]) {
		await page.setViewportSize({ width: 1280, height });
		const { query, ...meta } = await stops(page, specimen, height);
		for (const lang of ['ko', 'en']) {
			query.set('lang', lang);
			for (const theme of ['default', ...candidates]) {
				query.set('theme', theme);
				await open(page, specimen, query);
				await expect(page.locator(active)).toContainText(lang === 'en' ? 'Triangular numbers in dots' : '점으로 그리는 삼각수');
				expect(await clippedCover(page), [theme, lang, height].join(' ')).toEqual([]);
				for (let at = 1; at < meta.stops; at++) {
					await seek(page, at);
					expect(await overflowsOf(page.mainFrame(), height), [theme, lang, height, at].join(' ')).toEqual([]);
				}
			}
		}
	}
});

test('후보·멈춤점·높이별 그림과 캐시를 구분하고 잘못된 요청을 거부한다', async ({ page, browserName }) => {
	test.setTimeout(90_000);
	const { query } = await stops(page, specimen);
	const pictures = new Set<string>();
	const tags = new Set<string | undefined>();
	for (const [theme, at, height] of [
		['paper-register', 5, 720], ['night-field', 5, 720], ['paper-register', 6, 720], ['paper-register', 5, 800]
	] as const) {
		const pinned = (await stops(page, specimen, height)).query;
		pinned.set('theme', theme);
		const first = await thumbnail(page, specimen, at, pinned);
		expect(first.engine).toContain(browserName + '/');
		expect(first).toMatchObject({ width: 1280, height, cache: 'miss' });
		expect(first.tag).toMatch(/^"[a-f0-9]{64}"$/);
		pictures.add(first.pixels);
		tags.add(first.tag);
		expect(await thumbnail(page, specimen, at, pinned)).toEqual({ ...first, cache: 'hit' });
	}
	expect([pictures.size, tags.size]).toEqual([4, 4]);
	for (const path of ['/capture', '/thumbnails/0', '/stops']) {
		for (const invalid of ['theme=', 'theme=default&theme=night-field', 'theme=absent', 'height=1', 'height=720&height=800', 'lang=fr', 'lang=ko&lang=en',
			'generation=a&generation=b', 'comparison=a&comparison=b']) {
			expect((await page.request.get(specimen + path + '?' + invalid)).status(), path + '?' + invalid).toBe(400);
		}
		for (const changed of ['generation=old', 'comparison=old', query.toString().replace('720', '800')]) {
			expect((await page.request.get(specimen + path + '?' + changed)).status()).toBe(409);
		}
	}
	for (const at of ['-1', '01', '0.5', '9007199254740992']) {
		expect((await page.request.get(specimen + '/thumbnails/' + at)).status()).toBe(400);
	}
	expect((await page.request.get(specimen + '/thumbnails/14')).status()).toBe(404);
	expect((await page.request.get('/decks/specimen/capture')).status()).toBe(404);
	expect((await page.request.get('/decks/specimen/thumbnails/0')).status()).toBe(404);
});

test('내용의 동명 덱과 작업 공간의 테마를 구분하고 덱 파일과 굽기 입력을 보존한다', async ({ page }) => {
	test.setTimeout(120_000);
	const content = await contentRepo();
	try {
		const draft = await content.addWorktree('draft', 'draft');
		await rename(join(draft, 'themes/night-field'), join(draft, 'night-field'));
		const named = (title: string) => deckJson({ id: 'specimen', title, segments: [
			{ id: 'cover', scene: 'title', sceneVersion: 1, seed: 1, props: { title }, beats: [] }
		] });
		await putDeck(content.root, 'specimen', named('라이브의 덱'));
		await putDeck(draft, 'specimen', named('작업 공간의 덱'));
		const hub = await startHub({ content: content.root });
		try {
			const list = async () => (await page.request.get(hub.url + '/decks.json')).json();
			const before = await list();
			const covers = new Set<string>();
			for (const [root, prefix, title] of [[content.root, '', '라이브의 덱'], [draft, '/w/draft', '작업 공간의 덱']] as const) {
				const base = hub.url + prefix;
				const deck = base + '/decks/specimen';
				const builtin = base + specimen;
				const original = await stops(page, deck);
				const inner = await stops(page, builtin);
				expect(original).toMatchObject({ title, stops: 1, generation: inner.generation });
				expect(inner).toMatchObject({ stops: 14, title: '테마 견본 덱' });
				expect(original.input).not.toBe(inner.input);
				expect((await page.request.get(deck + '/capture?' + inner.query)).status()).toBe(409);
				for (const [path, meta] of [[deck, original], [builtin, inner]] as const) {
					await open(page, path, meta.query);
					await expect(page.locator(active)).toHaveAttribute('data-theme', 'default');
					meta.query.set('theme', 'paper-register');
					await open(page, path, meta.query);
					await expect(page.locator(active)).toHaveAttribute('data-theme', 'paper-register');
					await expect(page.locator(active + ' h1')).toHaveText(path === deck ? title : '점으로 그리는 삼각수');
					covers.add((await thumbnail(page, path, 0, meta.query)).pixels);
					const night = await page.request.get(path + '/capture?theme=night-field');
					expect(night.status()).toBe(prefix ? 400 : 200);
				}
				expect(await readFile(join(root, 'decks/specimen/deck.json'), 'utf8')).toBe(named(title));
			}
			expect(covers.size).toBe(3);
			expect((await list()).decks).toEqual(before.decks);
			const deck = hub.url + '/decks/specimen';
			const previous = await stops(page, deck);
			await putDeck(content.root, 'specimen', named('바뀐 덱'));
			const next = await stops(page, deck);
			expect(next.generation).toBe(previous.generation);
			expect(next.input).not.toBe(previous.input);
			for (const path of ['/capture', '/thumbnails/0']) {
				expect((await page.request.get(deck + path + '?' + previous.query)).status()).toBe(409);
			}
		} finally {
			await hub.close();
		}
	} finally {
		await content.cleanup();
	}
});

test('내장 그림을 읽는 중 테마 세대가 바뀌면 게시하지 않고 새 색으로 다시 찍는다', async ({ browserName }) => {
	test.setTimeout(120_000);
	const tmp = await tempDir('ph-specimen-race-');
	const cacheDir = join(tmp.dir, 'cache');
	const contentRoot = join(tmp.dir, 'content');
	try {
		await mkdir(contentRoot);
		await emptyContent(contentRoot);
		await install(contentRoot);
		const theme = join(contentRoot, 'themes/plain');
		await mkdir(theme);
		const build = async (color: string) => {
			await writeFile(join(theme, 'theme.css'), themeCss('plain').replace('--color-slide-bg: #1d1d1f', '--color-slide-bg: ' + color));
			const generation = await buildGeneration({ hubRoot: HUB, contentRoot, cacheDir }, scanScenes, HUB_THEME_CONTRACT, quietLog);
			if (!generation.ok) throw new Error(JSON.stringify(generation.errors));
			expect(generation.themeErrors).toEqual([]);
			return { generation, lastBuild: null };
		};
		let current = await build('#123456');
		const next = await build('#fedcba');
		expect(next.generation.manifest.id).not.toBe(current.generation.manifest.id);
		const pictures = createThumbnails({
			cacheDir, engine: browserName === 'webkit' ? 'webkit' : 'chromium',
			verifyMedia: diagram.verified,
			serveMedia: captureMedia(async (sha, range) => {
				// 브라우저가 첫 화면 바로 뒤 구간의 그림을 요청했다. 현재 촬영만 처음 세대를 끝까지 쓴다.
				current = next;
				return diagram.serve(sha, range);
			})
		});
		try {
			const query = new URLSearchParams('theme=plain');
			const take = () => pictures.serve(new Request('http://example.invalid/themes/specimen/thumbnails/0'), (document) =>
				thumbnailSource(current, { deck: null, stop: '0' }, query, document, specimenPorts(current)));
			const stale = await take();
			expect(current).toBe(next);
			expect(stale.status).toBe(409);
			expect(stale.headers.has('etag')).toBe(false);
			expect(await listFiles(join(cacheDir, 'thumbnails'))).toEqual([]);
			const fresh = await take();
			expect(fresh.headers.get('x-thumbnail-cache')).toBe('miss');
			const png = PNG.sync.read(Buffer.from(await fresh.arrayBuffer()));
			expect([...png.data.subarray(0, 4)]).toEqual([254, 220, 186, 255]);
			expect((await take()).headers.get('x-thumbnail-cache')).toBe('hit');
		} finally {
			await pictures.close();
		}
	} finally {
		await tmp.cleanup();
	}
});
