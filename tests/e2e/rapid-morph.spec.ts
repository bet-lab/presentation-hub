/** 첫 화면을 본 뒤 두 청크가 오기 전에 두 번 넘긴다. 모핑의 출발 구간은 아직 무대에 없다. */
import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { copyExampleContent } from '../helpers/build.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { morphContent } from '../helpers/morph.ts';

let content: Awaited<ReturnType<typeof copyExampleContent>>;
let hub: Hub;
test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await copyExampleContent();
	await morphContent(content.root);
	const first = { id: 'first', scene: 'title', sceneVersion: 1, seed: 9, props: { title: '첫 화면' }, beats: [] };
	const second = { ...first, id: 'second', scene: 'orbit-dom', props: { side: 'left', state: 'still' } };
	const third = {
		...second, id: 'third', scene: 'orbit-canvas', props: { side: 'right', state: 'still' },
		enter: { kind: 'morph', dur: 1000, ease: 'linear' }
	};
	await putDeck(content.root, 'rapid', deckJson({ id: 'rapid', title: '궤도', segments: [first, second, third] }));
	hub = await startHub({ content: content.root });
});
test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

test.use({ viewport: { width: 1280, height: 720 } });

declare global {
	interface Window {
		__rapidTime: number;
		__rapidResult?: string;
	}
}

/** 글꼴과 렌더 프레임은 계속 돌리고, 전환 시각만 시험에서 옮긴다. */
async function advance(page: Page, ms = 0) {
	await page.evaluate(async (delta) => {
		const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
		await frame();
		await frame();
		window.__rapidTime += delta;
		await frame();
		await frame();
	}, ms);
}

const pixels = async (page: Page) => PNG.sync.read(await page.screenshot()).data;
const live = '.ph-stage:not([inert])';

for (const scenario of ['중간 먼저', '도착 먼저', '도착 실패'] as const) {
	test('두 번 넘긴 모핑에서 첫 무대를 보존한다. ' + scenario, async ({ page }) => {
		const middle = Promise.withResolvers<void>();
		const destination = Promise.withResolvers<void>();
		const requested = new Set<string>();
		await page.route('**/scenes/orbit-*.js', async (route) => {
			const isMiddle = route.request().url().includes('orbit-dom');
			requested.add(isMiddle ? 'middle' : 'destination');
			await (isMiddle ? middle : destination).promise;
			if (!isMiddle && scenario === '도착 실패') await route.abort('failed');
			else await route.continue();
		});
		try {
			await page.goto(hub.url + '/decks/rapid/present', { waitUntil: 'domcontentloaded' });
			const title = page.locator(live + ' h1');
			await expect(title).toHaveText('첫 화면');
			await page.evaluate(async () => {
				await document.fonts.ready;
				window.__rapidTime = performance.now();
				performance.now = () => window.__rapidTime;
				// 첫 화면에서 등록한 준비 약속이 가장 새 이동의 결과를 받아야 한다.
				void window.__deck.ready().then(
					() => { window.__rapidResult = '도착'; },
					(error: Error) => { window.__rapidResult = error.name + ' ' + error.message; }
				);
			});
			await advance(page);
			const first = await pixels(page);
			const expectFirst = async () => {
				await expect(title).toHaveText('첫 화면');
				await expect(page.locator(live)).toHaveCount(1);
				expect((await pixels(page)).equals(first)).toBe(true);
				await expect(page.locator('.ph-morph')).toHaveCount(0);
			};
			await page.keyboard.press('ArrowRight');
			await expect.poll(() => requested.size).toBe(2);
			await page.keyboard.press('ArrowRight');
			await advance(page, 2000);
			await expectFirst();
			expect(await page.evaluate(() => window.__rapidResult)).toBeUndefined();

			if (scenario === '도착 실패') {
				const failed = page.waitForEvent('requestfailed', (request) => request.url().includes('orbit-canvas'));
				destination.resolve();
				await failed;
				await expect.poll(async () => {
					await advance(page, 1000);
					return page.evaluate(() => window.__rapidResult);
				}).toMatch(/ready-failed.*third/);
				const late = page.waitForResponse('**/scenes/orbit-dom-*.js');
				middle.resolve();
				await late;
				await advance(page, 1000);
				await expectFirst();
				await expect(page.locator('.ph-stage')).toHaveCount(1);
				return;
			}

			const domFirst = scenario === '중간 먼저';
			const early = page.waitForResponse(domFirst ? '**/scenes/orbit-dom-*.js' : '**/scenes/orbit-canvas-*.js');
			(domFirst ? middle : destination).resolve();
			await early;
			await advance(page, 2000);
			await expectFirst();
			(domFirst ? destination : middle).resolve();
			const anchors = page.locator('.ph-morph [data-morph-anchor]');
			await expect(anchors).toHaveCount(4);
			await expect(page.locator('.ph-stage h1')).toHaveCount(0);
			await expect(page.locator(live + ' canvas')).toHaveAttribute('data-phase', 'entering');
			await advance(page, 500);
			await expect(page.locator(live)).toHaveCSS('opacity', '0.5');
			await page.keyboard.press('ArrowLeft');
			await expect(anchors).toHaveCount(0);
			await expect(page.locator(live + ' .board')).toHaveAttribute('data-phase', 'active');
			await expect(page.locator('.ph-stage[inert] canvas')).toHaveAttribute('data-phase', 'idle');
			await page.evaluate(() => window.__deck.ready());
			expect(await page.evaluate(() => window.__rapidResult)).toBe('도착');
			await page.keyboard.press('ArrowRight');
			await expect(anchors).toHaveCount(4);
			await advance(page, 1000);
			await page.evaluate(() => window.__deck.ready());
			await expect(page.locator(live + ' canvas')).toHaveAttribute('data-phase', 'active');
			await expect(page.locator('.ph-stage[inert] .board')).toHaveAttribute('data-phase', 'idle');
			await expect(page.locator('.ph-stage')).toHaveCount(2);
			await expect(page.locator('.ph-morph')).toHaveCount(0);
		} finally {
			middle.resolve();
			destination.resolve();
		}
	});
}
