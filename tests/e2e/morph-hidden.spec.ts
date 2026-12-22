/** 원본을 위로 떼어 내며 가려진 글·그림을 노출하거나, 글꼴 밖의 배치 문맥을 잃지 않아야 한다. */
import { expect, test, type Frame } from '@playwright/test';
import { PNG } from 'pngjs';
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
	// embed는 첫 세대가 없으면 안내만 그리므로 세대를 기다리는 덱 목록부터 받는다.
	const list = await fetch(hub.url + '/decks.json');
	expect(list.ok).toBe(true);
	await list.body?.cancel();
});
test.afterAll(async () => {
	await hub?.close();
	await content?.cleanup();
});

declare global {
	interface Window {
		__hiddenTime: number;
		__hiddenReports: unknown[];
	}
}

test.use({ viewport: { width: 1280, height: 720 } });

async function advance(frame: Frame, ms: number) {
	await frame.evaluate(async (delta) => {
		const tick = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
		await tick();
		await tick();
		window.__hiddenTime += delta;
		await tick();
		await tick();
	}, ms);
}

const cases = [
	['잘린 글', null],
	['비율로 자른 타원', null],
	['가려진 가장자리', null],
	['소수 픽셀에 가려진 가장자리', /물리 픽셀/],
	['강조한 한 줄', null],
	['배율의 반올림으로만 겹친 앞뒤 글', null],
	['열 두 칸', null],
	['기준선이 다른 위 첨자', /기준선/],
	['두 줄의 인라인', /여러 줄/],
	['배경 필터', /배경 필터/],
	['진행률', /진행률/],
	['측정값', /측정값/],
	['말줄임', /글줄 수/],
	['열 배 줄인 그림', /축소 비율/],
	['겹친 두 잘림', null],
	['상속 언어', null],
	['불투명한 형제', /겹/],
	['형제에 가려진 그림자', /겹/],
	['그림 위의 글자', /겹/],
	['앞에 놓인 그림', /겹/],
	['첫 글자의 배경과 여백', /가상 요소/],
	['첫 글자의 여백', /가상 요소/],
	['병합된 셀', /표/],
	['스크롤한 내용', /스크롤/]
] as const;

type Shape = typeof cases[number][0];

/** 두 무대의 제목을 같은 자리에 두고 표시만 원래 경로대로 움직인다. */
async function arrange(anchor: HTMLElement, shape: Shape) {
	const parent = document.createElement('div');
	parent.style.cssText = 'position:absolute;left:120px;top:160px;width:200px;height:90px;color:white;font:36px/1.2 sans-serif';
	anchor.before(parent);
	parent.append(anchor);
	anchor.style.cssText = 'position:relative;inset:0;width:200px;height:90px;background:#0055cc';
	anchor.textContent = '목표';
	if (shape === '잘린 글' || shape === '겹친 두 잘림') {
		parent.style.overflow = 'hidden';
		anchor.style.display = 'flex';
		anchor.innerHTML = '<span style="flex:none;width:200px">목표</span><span style="flex:none;width:200px;background:#cd3000">추가</span>';
		if (shape === '겹친 두 잘림') {
			const inner = document.createElement('div');
			inner.style.cssText = 'width:300px;height:70px;overflow:hidden';
			parent.append(inner);
			inner.append(anchor);
		}
	} else if (shape === '비율로 자른 타원') {
		parent.style.cssText += ';overflow:hidden;border-radius:50%;height:100px';
		anchor.style.cssText += ';width:300px;height:100px;left:-50px;background:#cd3000';
	} else if (shape.endsWith('가려진 가장자리')) {
		const cover = document.createElement('div');
		cover.style.cssText = 'position:absolute;left:40px;top:-30px;width:40px;height:40px;background:#cd3000';
		parent.append(cover);
	} else if (shape === '열 두 칸') {
		anchor.innerHTML = '<table style="border-collapse:collapse"><colgroup><col span="2" style="background:yellow"><col></colgroup>' +
			'<tbody><tr><td>난방</td><td>12.4</td><td>kWh</td></tr></tbody></table>';
	} else if (shape === '강조한 한 줄' || shape === '두 줄의 인라인' || shape === '기준선이 다른 위 첨자') {
		parent.style.width = shape === '두 줄의 인라인' ? '100px' : '600px';
		parent.style.lineHeight = '2.4';
		const body = shape === '기준선이 다른 위 첨자' ? '10<sup>−3</sup> m' : '가운데 <strong>강조</strong> 글';
		parent.innerHTML = '앞 글 <span data-anchor="heading">' + body + '</span> 뒤 글';
	} else if (shape === '배율의 반올림으로만 겹친 앞뒤 글') {
		parent.style.width = '600px';
		parent.innerHTML = '앞 글 <span data-anchor="heading">가운데 <strong>강조</strong> 글</span> 뒤 글';
		const [before, title, after] = parent.childNodes;
		const edges = (node: Node) => {
			const range = document.createRange();
			range.selectNodeContents(node);
			return range.getBoundingClientRect();
		};
		// 앵커의 자리는 상자와 글줄을 합친 것이다. 맞붙은 글과 어긋나는 글자 크기는 글꼴과 배율에 달려 있어 이 장면에서 찾고, 없으면 맞붙은 채로 본다.
		const overlaps = () => {
			const boxes = [edges(title), (title as Element).getBoundingClientRect()];
			return boxes.some((box) => box.left < edges(before).right || box.right > edges(after).left);
		};
		for (let size = 24; size < 48 && !overlaps(); size += 1 / 16) parent.style.fontSize = size + 'px';
	} else if (shape === '배경 필터') {
		anchor.style.backdropFilter = 'blur(14px)';
	} else if (shape === '진행률') {
		anchor.innerHTML = '<progress max="1" value="0.7"></progress>';
	} else if (shape === '측정값') {
		anchor.innerHTML = '<meter value="0.4"></meter>';
	} else if (shape === '말줄임') {
		anchor.style.cssText += ';display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden';
		anchor.textContent = '글이 두 줄을 넘으면 다음 줄을 보여 주지 않는다';
	} else if (shape === '열 배 줄인 그림') {
		const canvas = document.createElement('canvas');
		canvas.width = 1000;
		canvas.height = 700;
		const image = new Image();
		image.src = canvas.toDataURL();
		await image.decode();
		image.style.cssText = 'width:100px;height:70px';
		anchor.replaceChildren(image);
	} else if (shape === '상속 언어') {
		parent.lang = 'tr';
		anchor.style.textTransform = 'uppercase';
		anchor.textContent = 'izmir bilgi';
	} else if (shape === '불투명한 형제') {
		const cover = document.createElement('div');
		cover.style.cssText = 'position:absolute;inset:0;background:#cd3000;pointer-events:none';
		cover.textContent = '추가';
		parent.append(cover);
	} else if (shape === '형제에 가려진 그림자') {
		anchor.style.boxShadow = '200px 0 #cd3000';
		const cover = document.createElement('div');
		cover.style.cssText = 'position:absolute;left:200px;top:0;width:200px;height:90px;background:#0055cc';
		parent.append(cover);
	} else if (shape === '그림 위의 글자' || shape === '앞에 놓인 그림') {
		const image = new Image();
		image.src = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="red"/></svg>';
		await image.decode();
		image.style.cssText = 'position:absolute;left:60px;top:12px;pointer-events:none';
		if (shape === '앞에 놓인 그림') {
			image.style.zIndex = '2';
			parent.before(image);
			image.style.cssText += ';left:180px;top:172px';
		} else {
			anchor.removeAttribute('data-anchor');
			image.dataset.anchor = 'heading';
			anchor.style.cssText = 'position:absolute;left:100px;top:20px;pointer-events:none';
			parent.prepend(image);
		}
	} else if (shape === '병합된 셀') {
		parent.innerHTML = '<table style="border-collapse:collapse"><tbody><tr><td data-anchor="heading" rowspan="2" style="border:4px solid white">합계</td><td>금액</td></tr><tr><td>건수</td></tr></tbody></table>';
	} else if (shape === '스크롤한 내용') {
		anchor.style.overflow = 'hidden';
		anchor.innerHTML = '<div style="height:90px;background:#cd3000">추가</div><div style="height:90px">목표</div>';
		anchor.scrollTop = 90;
	} else {
		anchor.textContent = 'Autumn';
	}
}

function redPixels(bytes: Buffer) {
	const { data } = PNG.sync.read(bytes);
	let red = 0;
	for (let i = 0; i < data.length; i += 4) if (data[i] > 180 && data[i + 1] < 70) red++;
	return red;
}

for (const [shape, excluded] of cases) {
	test(shape + (excluded ? ' 사례에서 제목만 원본에 남고 표시가 움직인다' : ' 사례에서 두 짝을 보존한다'), async ({ page }) => {
		await page.addInitScript(() => {
			window.__hiddenTime = 1000;
			performance.now = () => window.__hiddenTime;
			window.__hiddenReports = [];
			window.addEventListener('message', (event) => {
				if (event.source === document.querySelector('iframe')?.contentWindow &&
					event.origin === location.origin && event.data?.type === 'transition') window.__hiddenReports.push(event.data);
			});
		});
		await page.goto(hub.url + '/test-pages/embed?deck=dom-move&at=1');
		await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '1');
		const player = page.locator('iframe');
		// 같은 덮개를 논리 캔버스와 정확히 맞는 창과 소수 배율의 기본 창에서 각각 검사한다.
		if (shape === '가려진 가장자리') {
			await player.evaluate((el: HTMLElement) => {
				el.style.cssText = 'position:fixed;left:0;top:0;width:1280px;height:720px;max-width:none;max-height:none;transform:none';
			});
		}
		const frame = await (await player.elementHandle())?.contentFrame();
		if (!frame) throw new Error('무대 문서가 없다');
		if (shape.startsWith('첫 글자')) {
			const bg = shape.endsWith('배경과 여백') ? 'background:#cd3000' : '';
			await frame.addStyleTag({ content: '.ph-stage [data-anchor="heading"]::first-letter { padding-right:40px;' + bg + ' }' });
		}
		const titles = frame.locator('.ph-stage [data-anchor="heading"]');
		await expect(titles).toHaveCount(2);
		for (const title of await titles.all()) await title.evaluate(arrange, shape);
		await page.locator('[data-slot="covered-frame-cover"]').focus();
		await page.keyboard.press('ArrowRight');
		await expect.poll(() => page.evaluate(() => window.__hiddenReports.length)).toBe(1);
		await advance(frame, 0);
		const sample = ['잘린 글', '겹친 두 잘림', '스크롤한 내용', '형제에 가려진 그림자', '불투명한 형제', '첫 글자의 배경과 여백', '비율로 자른 타원'].includes(shape) ||
			shape.endsWith('가려진 가장자리');
		const start = sample ? redPixels(await player.screenshot()) : 0;
		await advance(frame, 1);
		const mid = sample ? redPixels(await player.screenshot()) : 0;
		if (shape === '잘린 글' || shape === '겹친 두 잘림' || shape === '스크롤한 내용' || shape === '형제에 가려진 그림자') {
			expect(start).toBe(0);
			expect(mid).toBe(0);
		}
		if (shape === '불투명한 형제' || shape === '첫 글자의 배경과 여백' || shape.endsWith('가려진 가장자리')) {
			expect(start).toBeGreaterThan(0);
			expect(mid).toBe(start);
		}
		expect(await page.evaluate(() => window.__hiddenReports)).toMatchObject([{
			actual: 'morph', matched: excluded ? ['mark'] : ['heading', 'mark'],
			excluded: excluded ? [{ name: 'heading', reason: expect.stringMatching(excluded) }] : []
		}]);
		const copies = frame.locator('[data-morph-anchor="heading"]');
		await expect(copies).toHaveCount(excluded ? 0 : 2);
		if (shape === '가려진 가장자리') {
			expect(start).toBe(1600);
			await expect(frame.locator('[data-morph-anchor="heading"] > *').first()).toHaveCSS('clip-path', /^path\(/);
		}
		if (shape === '비율로 자른 타원') {
			expect(start).toBeGreaterThan(0);
			await expect(frame.locator('[data-morph-anchor="heading"] > *').first()).toHaveCSS('clip-path', /round 100px \/ 50px/);
		}
		if (shape === '강조한 한 줄' || shape === '열 두 칸') {
			const selector = shape === '열 두 칸' ? 'td' : 'strong';
			if (shape === '열 두 칸') await expect(copies.first().locator('col').first()).toHaveJSProperty('span', 2);
			const original = frame.locator('[data-phase="leaving"] [data-anchor="heading"]');
			const geometry = (nodes: Element[]) => nodes.map((el) => {
				const { x, y, width, height } = el.getBoundingClientRect();
				return [x, y, width, height];
			});
			const source = await original.locator(selector).evaluateAll(geometry);
			const copy = await copies.first().locator(selector).evaluateAll(geometry);
			expect(source).toHaveLength(shape === '열 두 칸' ? 3 : 1);
			expect(copy).toHaveLength(source.length);
			for (const [i, rect] of source.entries()) {
				for (const [j, n] of rect.entries()) expect(copy[i][j]).toBeCloseTo(n, 1);
			}
		}
		if (shape === '상속 언어') {
			expect(await frame.locator('[data-morph-anchor="heading"] > *').allInnerTexts()).toEqual(['İZMİR BİLGİ', 'İZMİR BİLGİ']);
			await expect(frame.locator('[data-morph-anchor="heading"] > :lang(tr)')).toHaveCount(2);
		}
		const mark = frame.locator('[data-morph-anchor="mark"][data-morph-side="leaving"]');
		const x = await mark.evaluate((el) => el.getBoundingClientRect().left);
		await advance(frame, 499);
		expect(await mark.evaluate((el) => el.getBoundingClientRect().left)).toBeLessThan(x);
		await expect(frame.locator('[data-phase="leaving"] [data-anchor="heading"]')).toHaveCSS('opacity', excluded ? '1' : '0');
	});
}
