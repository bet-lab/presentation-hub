/** 실제 발표 시계로 예제 덱을 왕복한다. 측정값은 JSON으로 남기고 속도에 합격선을 두지 않는다. */
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { ReadFrameTiming } from '../../src/slices/stage/index.ts';
import { ready } from '../helpers/baked-deck.ts';
import { copyExampleContent } from '../helpers/build.ts';
import { startHub } from '../helpers/hub.ts';

declare global {
	interface Window {
		__deckFrameTiming?: ReadFrameTiming;
	}
}

/** 주소와 장면의 진행도 표지를 함께 읽는다. 장면 시각으로 움직이는 영상은 따로 본다. */
async function stop(page: Page, at: number) {
	await ready(page);
	const seen = await page.evaluate(() => {
		const stages = document.querySelectorAll('.ph-stage:not([inert])');
		const stage = stages[0];
		const section = stage?.querySelector('section');
		return {
			at: new URLSearchParams(location.hash.slice(1)).get('at'),
			shown: stages.length,
			heading: stage?.querySelector('h1, h2')?.textContent,
			pan: section?.style.getPropertyValue('--scene-pan') || null,
			parts: Array.from(stage?.querySelectorAll('[data-progress-part]') ?? [], (part) =>
				[part.getAttribute('data-progress-part'), part.className, part.getAttribute('style')])
		};
	});
	const pan = [0, 1, 2, 3, null, null, 3, 4, 5][at];
	expect(seen.at).toBe(String(at));
	expect(seen.shown).toBe(1);
	expect(seen.pan).toBe(pan === null ? null : String(pan));
	expect(seen.parts.length > 0).toBe(pan !== null);
	expect(seen.heading).toBeTruthy();
	return seen;
}

/** 9자리 왕복과 임의 이동을 확인한 뒤, 화면과 분리된 계측 결과를 읽는다. */
async function play(page: Page, url: string) {
	await page.goto(url);
	const visited = [await stop(page, 0)];
	expect(await page.evaluate(() => window.__deck.stops())).toBe(9);
	expect(await page.evaluate(() => window.__deckFrameTiming?.().rows.every((row) => row.intervalMs.count === 0))).toBe(true);
	for (let at = 1; at < 9; at++) {
		await page.keyboard.press(at % 2 ? 'ArrowRight' : 'PageDown');
		visited.push(await stop(page, at));
		// 도착 뒤에도 흐르는 장면을 관찰한다. 성능에 관계없이 같은 수의 화면 갱신을 거친다.
		await page.evaluate(async () => {
			for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
		});
	}
	const clip = page.locator('.ph-stage:not([inert]) video');
	await expect.poll(() => clip.evaluate((el: HTMLVideoElement) => el.paused)).toBe(false);
	for (let at = 7; at >= 0; at--) {
		await page.keyboard.press('ArrowLeft');
		expect(await stop(page, at)).toEqual(visited[at]);
	}
	await page.keyboard.press('End');
	expect(await stop(page, 8)).toEqual(visited[8]);
	expect(await clip.evaluate((el: HTMLVideoElement) => el.currentTime)).toBeCloseTo(0.5, 1);
	await page.evaluate(() => window.__deck.seek(3));
	expect(await stop(page, 3)).toEqual(visited[3]);
	await page.keyboard.press('Home');
	expect(await stop(page, 0)).toEqual(visited[0]);
	const result = await page.evaluate(() => window.__deckFrameTiming?.());
	if (!result) throw new Error('발표 프레임 집계를 읽을 수 없다');
	expect(new Set(result.rows.map((row) => row.scene))).toEqual(new Set(['title', 'two-column', 'pan-board']));
	expect(result.rows.some((row) => row.phase === 'active' && row.intervalMs.count > 0)).toBe(true);
	expect(result.rows.some((row) => row.phase === 'dwelling' && row.intervalMs.count > 0)).toBe(true);
	expect(result.rows.some((row) => row.readyMs.count > 0)).toBe(true);
	for (const row of result.rows) {
		if (!['entering', 'active', 'dwelling'].includes(row.phase)) expect(row.intervalMs.count).toBe(0);
	}
	return result;
}

/** 원본에 글자·요소의 값과 만든 비율을 덧씌운다. 이어지는 두 구간은 같은 값을 갖는다 */
function dress(deck: { type?: object; segments: { canvas?: object; adjust?: object[]; scene: string }[] }) {
	deck.type = { scale: 1.05, body: { weight: 500 } };
	for (const segment of deck.segments) {
		segment.canvas = { w: 1280, h: 720 };
		segment.adjust = [{ at: '/title', size: 44, weight: 700, move: [4, 0] }];
		if (segment.scene === 'pan-board') segment.adjust.push({ at: '/steps', weight: 600 }, { at: '/clip', move: [12, 0] });
	}
}

const runs = [
	{ height: 720, dressed: false },
	{ height: 800, dressed: false },
	{ height: 800, dressed: true }
];
for (const { height, dressed } of runs) {
	const name = `1280x${height}${dressed ? '-adjust' : ''}`;
	test(`demo 9자리 왕복과 장면별 시간 ${name}`, async ({ page, browser }, info) => {
		test.setTimeout(90_000);
		const canvas = { width: 1280, height };
		await page.setViewportSize(canvas);
		const errors: string[] = [];
		page.on('pageerror', (error) => errors.push(error.message));
		// 720은 예제 원본, 800은 창과 논리 캔버스 높이를 함께 바꾼 사본이다.
		const content = height === 800 ? await copyExampleContent() : null;
		try {
			if (content) {
				const file = join(content.root, 'decks/demo/deck.json');
				const deck = JSON.parse(await readFile(file, 'utf8'));
				deck.canvas.h = height;
				if (dressed) dress(deck);
				await writeFile(file, JSON.stringify(deck));
			}
			const hub = content && await startHub({ content: content.root });
			try {
				const result = await play(page, (hub?.url ?? '') + '/decks/demo/present');
				await expect(page.locator('.ph-stage:not([inert]) .ph-theme')).toHaveCSS('height', height + 'px');
				if (dressed) {
					await expect(page.locator('.ph-stage:not([inert]) .ph-fit h2')).toHaveCSS('font-size', '44px');
					expect(await page.evaluate(() => window.__deck.missing())).toEqual([]);
				}
				expect(errors).toEqual([]);
				const engine = info.project.name;
				const file = info.outputPath(`frame-timing-${engine}-${name}.json`);
				await writeFile(file, JSON.stringify({ engine, version: browser.version(), canvas, ...result }, null, 2) + '\n');
				await info.attach('frame-timing', { path: file, contentType: 'application/json' });
			} finally {
				await hub?.close();
			}
		} finally {
			await content?.cleanup();
		}
	});
}

test('캡처 문서는 진단을 열지 않고 촬영한 자리에 머문다', async ({ page }) => {
	await page.goto('/decks/demo/capture');
	await ready(page);
	await page.evaluate(() => window.__deck.seek(8));
	await ready(page);
	await page.keyboard.press('Home');
	expect(await page.evaluate(() => '__deckFrameTiming' in window)).toBe(false);
	expect(await page.locator('.ph-stage:not([inert]) section').evaluate((el) => getComputedStyle(el).getPropertyValue('--scene-pan'))).toBe('5');
});
