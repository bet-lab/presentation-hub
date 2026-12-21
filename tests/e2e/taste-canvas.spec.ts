/** 별도 매체와 Git 공용 폴더를 가진 두 허브에서 실제 문서·스크립트·그림 요청을 확인한다. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { listFiles } from '../helpers/build.ts';
import { deviceMedia, objectAt } from '../helpers/media-add.ts';
import { test } from '../helpers/synced-hubs.ts';
import { canvasPath, collectCoast, directory, script } from '../helpers/taste-canvas.ts';

/** 기존 화면 안에서 제품과 같은 sandbox 속성으로 전용 읽기 주소를 연다. */
async function view(page: Page, origin: string, workspace: string, hash: string, info: TestInfo) {
	const url = origin + '/api' + workspace + canvasPath;
	const media = origin + '/media/' + hash;
	await page.goto(origin + '/decks');
	const document = page.waitForResponse(url);
	const program = page.waitForResponse((response) => response.url().startsWith(new URL('canvas.js?v=', url).href));
	const image = page.waitForResponse(media);
	await page.evaluate((src) => {
		const frame = window.document.createElement('iframe');
		frame.title = '해안의 색';
		frame.sandbox.add('allow-scripts');
		frame.src = src;
		frame.width = '420';
		frame.height = '260';
		window.document.body.replaceChildren(frame);
	}, url);
	const [html, js, png] = await Promise.all([document, program, image]);
	expect([html.status(), js.status(), png.status()]).toEqual([200, 200, 200]);
	const policy = html.headers()['content-security-policy'];
	expect(policy).toContain('sandbox allow-scripts');
	expect(policy).toContain("default-src 'none'");
	expect(policy).not.toContain('allow-same-origin');
	expect(policy).toContain('script-src ' + new URL(origin).host + new URL(js.url()).pathname + ';');
	expect(policy).toContain('img-src ' + new URL(origin).host + '/media/');
	expect(js.url()).toMatch(/canvas\.js\?v=[a-f0-9]{64}$/);
	expect(await js.text()).toBe(script);
	expect(png.headers()['content-type']).toBe('image/png');
	const frame = page.frameLocator('iframe[title="해안의 색"]');
	await expect(frame.getByRole('heading')).toHaveText('바다와 하늘');
	const picture = frame.getByRole('img', { name: '해안의 청록색' });
	await expect(picture).toBeVisible();
	await expect.poll(() => picture.evaluate((img: HTMLImageElement) =>
		[img.currentSrc, img.naturalWidth, img.naturalHeight, window.origin])).toEqual([media, 37, 13, 'null']);
	expect(await page.locator('iframe[title="해안의 색"]').evaluate((el: HTMLIFrameElement) => el.contentDocument)).toBeNull();
	await page.screenshot({ path: info.outputPath(workspace ? 'workspace.png' : 'live.png') });
}

test('인수한 작업 사본과 동기화한 새 기기에서 격리된 캔버스의 조각과 그림을 함께 연다', async ({ pair, page }, info) => {
	info.setTimeout(180_000);
	page.setDefaultTimeout(20_000);
	const { a, b, store, initial } = pair;
	await a.start(store);
	expect((await page.request.get(a.url + '/decks.json')).status()).toBe(200);
	const draft = await a.take('ocean');
	const { hash, bytes, commit, parent } = await collectCoast(a.home, draft, a.url);
	expect(await a.git(draft, 'show', '-s', '--format=%P', commit)).toBe(parent);
	expect(await a.head()).toBe(initial);
	expect((await page.request.get(a.url + '/api' + canvasPath)).status()).toBe(404);
	await view(page, a.url, '/w/ocean', hash, info);
	await page.goto('about:blank');
	await a.cli(draft, 0, 'land');
	const landed = await a.head();
	expect(await a.cli(a.home, 0, 'sync')).toContain(landed);
	await b.start(store);
	expect((await page.request.get(b.url + '/decks.json')).status()).toBe(200);
	expect(await b.head()).toBe(initial);
	expect(await listFiles(deviceMedia(b.root))).toEqual([]);
	expect((await page.request.get(b.url + '/media/' + hash)).status()).toBe(404);
	expect((await page.request.get(b.url + '/api' + canvasPath)).status()).toBe(404);
	expect(await b.cli(b.home, 0, 'sync')).toContain(landed);
	expect(await b.head()).toBe(landed);
	expect(await listFiles(join(b.root, directory))).toEqual(['canvas.js', 'index.html']);
	expect(await readFile(objectAt(deviceMedia(b.root), hash))).toEqual(bytes);
	expect(await listFiles(join(b.root, 'media/objects'))).toEqual([]);
	await view(page, b.url, '', hash, info);
});
