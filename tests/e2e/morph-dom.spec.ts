/** 원본을 가리기 시작하는 첫 프레임에서 글줄·목록 기호·잘림·그림 위치를 실제 장면과 대조한다. */
import { expect, test, type Frame, type Page } from '@playwright/test';
import { PNG } from 'pngjs';
import { ready } from '../helpers/baked-deck.ts';
import { copyExampleContent } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { morphContent } from '../helpers/morph.ts';

let content: Awaited<ReturnType<typeof copyExampleContent>>;
let hub: Hub;
test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await copyExampleContent();
	await morphContent(content.root);
	hub = await startHub({ content: content.root, env: { HUB_TEST_PAGES: '1' } });
});
test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

declare global {
	interface Window {
		__domTime: number;
		__domDecisions: unknown[];
	}
}

test.use({ viewport: { width: 1280, height: 720 } });
test.beforeEach(async ({ page }) => {
	await page.addInitScript(() => {
		window.__domTime = 1000;
		performance.now = () => window.__domTime;
		window.__domDecisions = [];
		window.addEventListener('message', (event) => {
			if (event.source === document.querySelector('iframe')?.contentWindow &&
				event.origin === location.origin && event.data?.type === 'transition') window.__domDecisions.push(event.data);
		});
	});
});

/** 시작 시각을 잡은 뒤 전환 시간만 보낸다. 스타일과 글꼴·그림의 배치는 양쪽 엔진이 직접 한다. */
async function advance(view: Page | Frame, ms: number) {
	await view.evaluate(async (delta) => {
		const frame = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
		await frame();
		await frame();
		window.__domTime += delta;
		await frame();
		await frame();
	}, ms);
}

const heading = '[data-anchor="heading"]';
const leaving = '[data-morph-anchor="heading"][data-morph-side="leaving"]';

/** 리눅스의 Chrome은 겹친 두 층을 더하며 채널 값이 1 낮아지기도 한다. 자리가 어긋나면 훨씬 크게 다르다. */
function expectColor(actual: number[], expected: number[]) {
	expect(actual).toHaveLength(expected.length);
	for (const [i, value] of expected.entries()) {
		expect(Math.abs(actual[i] - value), `받은 값 ${actual}, 기대한 값 ${expected}`).toBeLessThanOrEqual(1);
	}
}

/** 전환 전에만 실제 장면을 바꾼다. 키를 보낸 뒤에는 원본과 합성층 모두 읽기만 한다. */
async function prepareHeading(anchor: HTMLElement, kind: string) {
	if (kind === '목록') {
		anchor.innerHTML = '<ol start="7" style="margin:0"><li>item</li><li>item</li></ol>';
	} else if (kind === '절대 위치 자식') {
		anchor.style.cssText = 'position:static;margin:100px 0 0 80px';
		anchor.innerHTML = '<span style="position:absolute;top:125px;left:145px;background:#003ad2">일정</span>';
	} else if (kind.endsWith('인라인')) {
		anchor.removeAttribute('data-anchor');
		anchor.style.cssText = 'width:240px;position:absolute;top:100px;left:80px';
		if (kind === '확대한 인라인') anchor.style.transform = 'scale(1.25,.75)';
		anchor.innerHTML = '<span data-anchor="heading" style="font:28px/2.5 sans-serif;padding:6px;border:3px solid black;background:navy">Hello 궤도</span>';
	} else if (kind === '둥근 잘림') {
		const parent = document.createElement('div');
		parent.style.cssText = 'width:160px;height:80px;position:absolute;top:100px;left:80px;overflow:hidden;border-radius:80px';
		anchor.before(parent);
		parent.append(anchor);
		anchor.style.cssText = 'position:absolute;left:0;top:0';
	} else if (kind === '여러 줄과 배율') {
		anchor.style.cssText = 'transform:scale(1.25,.75);transform-origin:0 0;height:140px';
		anchor.textContent = '한 줄과 다음 줄을 같은 너비로 배치한다';
	} else if (kind === '격자') {
		anchor.style.cssText = 'display:grid;grid-template-columns:80px 80px;align-items:center';
		anchor.innerHTML = '<span>left</span><span>right</span>';
	} else if (kind === '표') {
		anchor.innerHTML = '<table style="width:160px;border-collapse:collapse"><tbody><tr><th colspan="2">부하 요약</th></tr><tr><td>난방</td><td>12.4</td></tr></tbody></table>';
	} else {
		const image = new Image();
		image.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="150" height="100"><rect x="40" width="110" height="60" fill="lime"/></svg>';
		await image.decode();
		image.style.cssText = 'width:120px;height:70px;object-fit:cover;object-position:center';
		anchor.replaceChildren(image);
	}
}

/** 합성층의 이동과 확대를 역산해 원본 글줄과 요소의 좌표·크기·개수를 비교한다. */
async function checkLines(page: Page, shape: string) {
	const geometry = await page.evaluate(({ heading, leaving }) => {
		const original = document.querySelector('[data-phase="leaving"] ' + heading);
		const frame = document.querySelector(leaving);
		const copy = frame?.firstElementChild;
		if (!original || !frame || !copy) throw new Error('앵커 그림이 없다');
		const box = original.getBoundingClientRect();
		const lines = (node: Element, origin: DOMRect) => {
			const range = document.createRange();
			range.selectNodeContents(node);
			return [...range.getClientRects()].map((r) => [
				(r.left - origin.left) * box.width / origin.width, (r.top - origin.top) * box.height / origin.height,
				r.width * box.width / origin.width, r.height * box.height / origin.height
			]);
		};
		return { original: lines(original, box), copy: lines(copy, frame.getBoundingClientRect()) };
	}, { heading, leaving });
	expect(geometry.copy).toHaveLength(geometry.original.length);
	if (shape === '여러 줄과 배율') expect(geometry.original.length).toBeGreaterThan(1);
	for (const [i, line] of geometry.original.entries()) {
		for (const [j, value] of line.entries()) expect(geometry.copy[i][j]).toBeCloseTo(value, 1);
	}
}

for (const shape of ['목록', '절대 위치 자식', '인라인', '확대한 인라인', '둥근 잘림', '여러 줄과 배율', '격자', '표', '그림']) {
	test(shape + '의 원본과 첫 1ms의 합성 그림이 같은 위치에 있고 취소하면 원본을 복구한다', async ({ page }) => {
		await page.goto(hub.url + '/decks/dom-move/present');
		await ready(page);
		await page.evaluate(() => window.__deck.seek(1));
		await ready(page);
		const active = page.locator('.ph-stage:not([inert]) ' + heading);
		await active.evaluate(prepareHeading, shape);
		const original = await active.evaluate((el) => el.outerHTML);
		await page.keyboard.press('ArrowRight');
		await expect(page.locator(leaving)).toHaveCount(1);
		await advance(page, 1);
		await expect(page.locator(leaving)).toHaveCSS('opacity', '0.999');
		const source = page.locator('[data-phase="leaving"] ' + heading);
		await expect(source).toHaveCSS('opacity', '0');
		if (shape === '목록') await expect(page.locator(leaving + ' ol')).toHaveJSProperty('start', 7);
		if (shape === '표') await expect(page.locator(leaving + ' th')).toHaveJSProperty('colSpan', 2);
		if (shape === '그림') await expect(page.locator(leaving + ' img')).toHaveCount(0);
		await checkLines(page, shape);
		const shot = PNG.sync.read(await page.screenshot());
		const rgb = (x: number, y: number) => [...shot.data.subarray((shot.width * y + x) * 4, (shot.width * y + x) * 4 + 3)];
		if (shape === '둥근 잘림') {
			expectColor(rgb(86, 105), rgb(10, 105));
			expectColor(rgb(147, 126), [240, 32, 48]);
		}
		if (shape === '절대 위치 자식') {
			expectColor(rgb(147, 126), [0, 58, 210]);
			expectColor(rgb(227, 226), rgb(10, 226));
		}
		if (shape === '그림') expectColor(rgb(147, 126), [0, 255, 0]);
		await page.keyboard.press('ArrowLeft');
		await ready(page);
		await expect(page.locator('.ph-morph')).toHaveCount(0);
		expect(await active.evaluate((el) => el.outerHTML)).toBe(original);
	});
}

for (const effect of ['배경 혼합', '첫 글자 장식', '바깥 목록의 둘째 항목']) {
	test(effect + '이 있는 제목만 원본 교차와 진단으로 돌리고 다른 짝은 함께 움직인다', async ({ page }) => {
		await page.goto(hub.url + '/test-pages/embed?deck=dom-move&at=1');
		await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '1');
		const frame = await (await page.locator('iframe').elementHandle())?.contentFrame();
		if (!frame) throw new Error('무대 문서가 없다');
		const title = frame.locator('.ph-stage:not([inert]) ' + heading);
		if (effect === '배경 혼합') await title.evaluate((el: HTMLElement) => el.style.mixBlendMode = 'multiply');
		if (effect === '첫 글자 장식') await frame.addStyleTag({ content: '.ph-stage [data-anchor="heading"]::first-letter { font-size: 90px; color: red }' });
		if (effect === '바깥 목록의 둘째 항목') {
			await title.evaluate((el) => {
				el.removeAttribute('data-anchor');
				el.innerHTML = '<ol><li>첫째</li><li data-anchor="heading">둘째</li></ol>';
			});
		}
		await page.locator('[data-slot="covered-frame-cover"]').focus();
		await page.keyboard.press('ArrowRight');
		await expect.poll(() => page.evaluate(() => window.__domDecisions.length)).toBe(1);
		expect(await page.evaluate(() => window.__domDecisions)).toMatchObject([{
			actual: 'morph', matched: ['mark'], excluded: [{ name: 'heading', reason: expect.stringMatching(/앞 장면/) }]
		}]);
		await advance(frame, 500);
		await expect(frame.locator('[data-morph-anchor="heading"]')).toHaveCount(0);
		await expect(frame.locator('[data-morph-anchor="mark"]')).toHaveCount(2);
		await expect(frame.locator('[data-phase="leaving"] ' + heading)).toHaveCSS('opacity', '1');
		await expect(frame.locator('.ph-stage:not([inert])')).toHaveCSS('opacity', '0.5');
	});
}

test.describe('무대 1.5배, 기기 배율 2의 그림 앵커', () => {
	test.use({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 2 });

	test('원본 크기와 4배로 확대한 SVG 모두 가는 선을 유지하고 매체를 다시 요청하지 않는다', async ({ page }) => {
		await page.goto(hub.url + '/decks/dom-move/present');
		await ready(page);
		await page.evaluate(() => window.__deck.seek(1));
		await ready(page);
		const requests: string[] = [];
		await page.route('**/diagram-*.svg', async (route) => {
			const url = route.request().url();
			requests.push(url);
			const width = url.endsWith('small.svg') ? 150 : 600;
			await route.fulfill({
				contentType: 'image/svg+xml', headers: { 'cache-control': 'no-store' },
				body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${width / 2}" viewBox="0 0 600 300">
					<rect width="600" height="300" fill="white"/><path d="M40 10h1v200h-1Z" fill="black"/></svg>`
			});
		});
		await page.locator('.ph-stage ' + heading).evaluateAll(async (anchors) => {
			await Promise.all(anchors.map(async (anchor) => {
				const image = new Image();
				image.src = anchor.closest('[inert]') ? '/diagram-native.svg' : '/diagram-small.svg';
				await image.decode();
				image.dataset.anchor = 'heading';
				image.style.cssText = 'position:absolute;left:100px;top:60px;width:600px;height:300px';
				anchor.replaceWith(image);
			}));
		});
		// 가로 1 논리 px의 검은 선이 실제로는 3픽셀이다. 양옆 흰 바탕까지 같은 위치에서 읽는다.
		const line = async () => {
			const shot = PNG.sync.read(await page.screenshot({ clip: { x: 209, y: 120, width: 4, height: 1 } }));
			return Array.from({ length: shot.width }, (_, x) => shot.data[x * 4]);
		};
		const original = await line();
		expect(original).toEqual([255, 255, 0, 0, 0, 255, 255, 255]);
		await page.keyboard.press('ArrowRight');
		await expect(page.locator(leaving)).toHaveCount(1);
		await advance(page, 1);
		expectColor(await line(), original);
		await advance(page, 998);
		expectColor(await line(), original);
		await expect(page.locator('.ph-morph img, .ph-morph [src]')).toHaveCount(0);
		expect(requests).toHaveLength(2);
	});
});
