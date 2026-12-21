import { readFile, stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { bakeMediaDeck, prepareMediaDeck } from '../helpers/bake-media.ts';
import { tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { matchTextureColor, matchVideoColor } from '../helpers/color.ts';
import { deviceMedia, objectAt, onlyRelation, sha256, tempContentRepo, type Cleanups } from '../helpers/media-add.ts';
import { sampleRgb } from '../helpers/png.ts';

// 장면이 1280×720 무대 위쪽의 왼쪽 절반에는 영상, 오른쪽 절반에는 WebGL 캔버스를 그린다.
test.use({ viewport: { width: 1280, height: 720 } });

/** 합성한 영상이 캡처에 나타날 때까지 가운데의 색을 본다. */
async function expectVideo(page: Page, color: 'red' | 'blue'): Promise<void> {
	await expect.poll(async () => {
		const png = await page.screenshot();
		return matchVideoColor(sampleRgb(png, { x: 160, y: 90, w: 320, h: 180 }));
	}).toMatchObject({ color });
}

/** WebGL 로 그린 네 칸의 안쪽 절반을 읽어 원본 PNG 의 색과 위치를 함께 확인한다. */
async function expectTexture(page: Page): Promise<void> {
	await expect.poll(async () => {
		const png = await page.screenshot();
		const cell = (x: number, y: number) => matchTextureColor(sampleRgb(png, { x, y, w: 160, h: 90 }));
		return [cell(720, 45), cell(1040, 45), cell(720, 225), cell(1040, 225)];
	}).toMatchObject([{ color: 'magenta' }, { color: 'cyan' }, { color: 'yellow' }, { color: 'orange' }]);
}

for (const mode of ['inline', 'folder'] as const) {
	test(`구운 덱(${mode})에서 오프라인으로 MOV 의 재생용 파생본을 재생·탐색하고 원본 PNG 를 WebGL 에 그린다`, async ({ page, context }) => {
		test.setTimeout(180_000);
		const cleanups: Cleanups = [];
		try {
			const repo = await tempContentRepo(cleanups);
			const work = await tempDir('ph-bake-media-');
			cleanups.push(work.cleanup);
			const content = await repo.addWorktree('draft', 'draft');
			const { play, png } = await prepareMediaDeck(content, work.dir);
			// 원본이 가장 작으면 픽셀을 읽는다는 선언을 무시해도 같은 그림을 고르게 된다.
			const objects = deviceMedia(repo.root);
			const webp = await onlyRelation(content, sha256(png), 'webp');
			expect((await stat(objectAt(objects, webp.sha))).size).toBeLessThan(png.length);
			const doc = pathToFileURL(await bakeMediaDeck(content, work.dir, mode, play)).href;
			const side = `media/${play}.mp4`;
			const allowed = [doc];
			if (mode === 'folder') allowed.push(new URL(side, doc).href);
			const unexpected: string[] = [];
			context.on('request', (request) => {
				const url = request.url().split('#')[0] ?? '';
				if (!/^(data|blob):/.test(url) && !allowed.includes(url)) unexpected.push(url);
			});
			await context.setOffline(true);
			await page.goto(doc);
			await page.evaluate(() => window.__deck.ready());
			expect(await page.evaluate(() => window.__deck.stops())).toBe(2);

			// 두 형식 모두 pixels: true 인 그림은 원본 바이트를 내장한다. MOV 원본과 포스터는 넣지 않는다.
			const { media } = JSON.parse((await page.locator('#ph-data').textContent()) ?? '') as { media: unknown };
			const mp4 = await readFile(objectAt(objects, play));
			expect(media).toEqual({
				[sha256(png)]: { url: `data:image/png;base64,${png.toString('base64')}` },
				[play]: mode === 'folder' ? { url: side } : { type: 'video/mp4', base64: mp4.toString('base64') }
			});
			const video = page.locator('video');
			const src = await video.evaluate((el: HTMLVideoElement) => el.currentSrc);
			if (mode === 'inline') expect(src).toMatch(/^blob:/);
			else expect(src).toBe(new URL(side, doc).href);
			await expectTexture(page);
			await expectVideo(page, 'red');

			await video.evaluate((el: HTMLVideoElement) => el.play());
			await expect.poll(() => video.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(0.1);
			await video.evaluate((el: HTMLVideoElement) => el.pause());
			await page.evaluate(async () => {
				await window.__deck.seek(1);
				await window.__deck.ready();
			});
			await expect(page.getByTestId('video-time')).toHaveText('2.5');
			await expectVideo(page, 'blue');
			expect(unexpected, '허용 목록 밖의 요청').toEqual([]);
		} finally {
			await cleanAll(cleanups);
		}
	});
}
