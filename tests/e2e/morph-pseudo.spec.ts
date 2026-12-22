/** 눈에 보이는 가상 요소와 상자 밖에 그린 그림자는 포인터 이벤트나 실제 DOM 자식 없이도 앵커를 가릴 수 있다. */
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
		__maskTime: number;
		__maskReports: unknown[];
	}
}

async function advance(frame: Frame, ms: number) {
	await frame.evaluate(async (delta) => {
		const tick = () => new Promise<void>((done) => requestAnimationFrame(() => done()));
		await tick();
		await tick();
		window.__maskTime += delta;
		await tick();
		await tick();
	}, ms);
}

// 두 면을 그리드의 같은 칸에 놓는다. 절대 위치인 다른 형제는 칸을 차지하지 않는다.
const grid = '.wrap { display:grid } .wrap > [data-anchor] { position:relative !important; grid-area:1/1 }';
const cell = 'position:static;grid-area:1/1;';
// 첫 칸이 비고 제목은 둘째 칸에 있다. 두 칸을 제목의 왼쪽으로 옮겨 놓아 제목의 화면 자리는 그대로다.
const columns = '.wrap { display:grid; grid-template-columns:240px 200px; left:-120px !important; width:440px !important } ' +
	'.wrap > [data-anchor] { position:relative !important; grid-area:1/2 }';
const second = 'grid-area:1/2/2/3;z-index:2;';
// 스크롤 폭을 넓히는 다른 형제를 뺀다.
const only = '.wrap > div:not([data-anchor]) { display:none } ';
// 두 칸을 끝에 맞춰 첫 칸과 제목이 부모의 왼쪽 밖으로 240px 나가 있다. 제목의 화면 자리는 그대로다.
const ending = only + '.wrap { display:grid; grid-template-columns:[first] 200px [second] 240px; justify-content:end; left:360px !important; width:200px !important } ' +
	'.wrap > [data-anchor] { position:relative !important; grid-area:1/1 }';
// 한 줄을 끝에 맞춰 제목이 부모의 왼쪽 밖으로 400px 나가 있다.
const lined = only + '.wrap { display:flex; justify-content:flex-end; left:520px !important; width:200px !important } ' +
	'.wrap > [data-anchor] { position:relative !important; flex:none }';
// 칸 사이의 계산식은 픽셀로 풀리지 않은 채로 읽힌다. 실제 간격은 220px이라 제목이 부모의 왼쪽 밖으로 460px 나가 있다.
const spaced = only + '.wrap { display:grid; grid-template-columns:200px 240px; column-gap:calc(100% + 20px); justify-content:end; left:580px !important } ' +
	'.wrap > [data-anchor] { position:relative !important; grid-area:1/1 }';
// 세로로 놓은 두 줄을 오른쪽에 맞춰 첫 줄의 제목이 부모의 왼쪽 밖으로 400px 나가 있다.
const wrapped = only + '.wrap { display:flex; flex-flow:column wrap; align-content:flex-end; left:520px !important } ' +
	'.wrap > [data-anchor] { position:relative !important; flex:none }';
// 앞뒤의 생성 상자가 한 줄에 함께 놓여 줄이 부모의 왼쪽 밖으로 440px 나가 있다. 제목은 앞 상자의 자리로 옮긴다.
const paired = only + '.wrap { display:flex; justify-content:end; left:560px !important } .wrap::after { content:""; flex:none; width:240px } ' +
	'.wrap > [data-anchor] { position:relative !important; left:-200px !important; flex:none }';
// 제목 아래의 둘째 줄이 부모의 끝 밖에 있다. 끌어온 면은 스크롤 높이에 남지 않는다.
const stacked = only + '.wrap { display:grid; grid-template-rows:90px 90px } .wrap > [data-anchor] { position:relative !important; grid-area:1/1 }';
// 제목의 옆에 붙은 두 칸이 넘치지 않고 너비를 꽉 채운다.
const filled = '.beside { display:grid; grid-template-columns:1fr 1fr; justify-content:center; width:200.375px }';
// 제목의 바로 오른쪽에 붙은 200×90 상자다.
const beside = 'inset:auto;left:200px;top:0;width:200px;height:90px;';

// 제목의 왼쪽부터 지정한 너비만큼 파란 덮개가 있다. 나머지 부분은 빨간 배경과 흰 글자다.
const cases: readonly (readonly [name: string, selector: string, rules: string, width: number, layout?: string])[] = [
	['조상', '.wrap::after', '', 200],
	['앞에 쌓인 조상의 첫 자식', '.wrap::before', '', 200],
	['빈 형제', '.zero::after', 'width:200px;height:90px', 200],
	['무대에 고정한 면', '.zero::after', 'position:fixed;left:120px;top:160px;width:200px;height:90px', 200],
	['절반 너비의 면', '.wrap::after', 'width:50%', 100],
	['제자리로 옮긴 면', '.wrap::after', 'left:100%;width:100%;translate:-100% 0', 200],
	['끝에 닿는 장식', '.wrap::after', 'left:100%;width:20px', 0],
	['옆으로 옮긴 장식', '.wrap::after', 'transform:translateX(210px)', 0],
	['투명한 면', '.wrap::after', 'background:transparent', 0],
	['보이지 않는 면', '.wrap::after', 'opacity:0', 0],
	['빈 형제 안에 잘린 면', '.clipped::after', 'width:200px;height:90px', 0],
	['뒤에 놓인 첫 자식', '.wrap::before', 'z-index:auto', 0],
	['뒤에 놓인 마지막 자식', '.wrap::after', 'z-index:-1', 0],
	['뒤에 놓인 형제', '.under::after', '', 0],
	['그리드에서 위층에 놓은 칸', '.wrap::after', cell + 'z-index:2', 200, grid],
	['그리드에서 층을 지정하지 않은 칸', '.wrap::after', cell + 'z-index:auto', 0, grid],
	['그리드에서 아래층에 놓은 칸', '.wrap::after', cell + 'z-index:-1', 0, grid],
	['그리드의 둘째 칸에 절대 위치로 놓은 면', '.wrap::after', second, 200, columns],
	['둘째 칸에서 절반만 덮은 면', '.wrap::after', second + 'inset:0 auto auto 0;width:100px;height:90px', 100, columns],
	['시작 쪽으로 넘친 칸에 절대 위치로 놓은 면', '.wrap::after', 'grid-area:1/1/2/2;z-index:2;', 200, ending],
	['시작 쪽으로 넘친 칸을 채운 면', '.wrap::after', 'position:static;grid-area:1/1;z-index:2;', 200, ending],
	['시작 쪽으로 넘친 줄에서 끌어온 면', '.wrap::after', 'position:relative;inset:auto;left:-200px;flex:none;width:200px;height:90px;margin-right:200px', 200, lined],
	['계산식으로 띄운 칸이 시작 쪽으로 넘친 면', '.wrap::after', 'grid-area:1/1/2/2;z-index:2;', 200, spaced],
	['시작 쪽으로 넘친 첫 줄로 끌어온 면', '.wrap::after', 'position:relative;inset:auto;left:-200px;flex:none;width:200px;height:90px;margin-right:200px;z-index:2', 200, wrapped],
	['뒤 상자에 밀려 시작 쪽으로 넘친 앞 상자', '.wrap::before', 'position:static;flex:none;width:200px;height:90px;z-index:2', 200, paired],
	['끝 쪽으로 넘쳤다가 끌어온 면', '.wrap::after', 'position:relative;inset:auto;top:-90px;grid-area:2/1;width:200px;height:90px;z-index:2', 200, stacked],
	['소수 너비를 꽉 채운 옆 칸의 장식', '.beside::after', 'position:static', 0, filled],
	['오른쪽에서 왼쪽으로 쓰는 글에서 양쪽 값을 준 면', '.beside::after', 'position:relative;inset:auto;left:200px;right:200px;display:block;width:200px;height:90px', 200, '.beside { direction:rtl }'],
	['상대 위치로 끌어온 면', '.beside::after', 'position:relative;inset:auto;left:-200px;display:block;width:200px;height:90px', 200],
	['오른쪽을 기준으로 끌어온 면', '.beside::after', 'position:relative;inset:auto;right:100px;display:block;width:200px;height:90px', 100],
	['상대 위치로 밀어낸 면', '.beside::after', 'position:relative;inset:auto;left:20px;display:block;width:200px;height:90px', 0],
	['음수 여백으로 끌어온 면', '.beside::after', 'position:static;display:block;margin-left:-200px;width:200px;height:90px', 200],
	['가상 요소의 그림자', '.wrap::after', beside + 'box-shadow:-200px 0 #0055cc', 200],
	['형제의 그림자', '.beside', beside + 'box-shadow:-200px 0 #0055cc', 200],
	['배율을 받은 형제의 그림자', '.beside', beside + 'scale:0.5;transform-origin:0 0;box-shadow:-300px 0 0 200px #0055cc', 200],
	['형제의 윤곽선', '.beside', beside + 'outline:60px solid #0055cc', 60],
	['닿지 않는 그림자', '.wrap::after', beside + 'box-shadow:20px 0 #0055cc', 0],
	['안쪽 그림자', '.wrap::after', beside + 'box-shadow:inset -200px 0 #0055cc', 0],
	['투명한 그림자', '.beside', beside + 'box-shadow:-200px 0 rgba(0,85,204,0)', 0],
	['뒤로 지나가는 그림자', '.beside', beside + 'z-index:-1;box-shadow:-200px 0 #0055cc', 0]
];

test.use({ viewport: { width: 1280, height: 720 } });
for (const [name, selector, rules, width, layout = ''] of cases) {
	test(name + (width ? '에 가린 제목만 원본에 남긴다' : ' 때문에 모핑을 포기하지 않는다'), async ({ page }) => {
		await page.addInitScript(() => {
			window.__maskTime = 1000;
			performance.now = () => window.__maskTime;
			window.__maskReports = [];
			window.addEventListener('message', (event) => {
				if (event.source === document.querySelector('iframe')?.contentWindow &&
					event.origin === location.origin && event.data?.type === 'transition') window.__maskReports.push(event.data);
			});
		});
		await page.goto(hub.url + '/test-pages/embed?deck=dom-move&at=1');
		await expect(page.getByTestId('embed-stop')).toHaveAttribute('data-at', '1');
		const player = page.locator('iframe');
		await player.evaluate((el: HTMLElement) => {
			el.style.cssText = 'position:fixed;left:0;top:0;width:1280px;height:720px;max-width:none;max-height:none;transform:none';
		});
		const frame = await (await player.elementHandle())?.contentFrame();
		if (!frame) throw new Error('무대 문서가 없다');
		await frame.addStyleTag({ content: `
			.wrap { position:absolute; left:120px; top:160px; width:200px; height:90px }
			.zero, .clipped, .under { position:absolute; inset:0 }
			.zero, .clipped { width:0; height:0; z-index:1 }
			.clipped { overflow:hidden }
			.under { z-index:-1 }
			.beside { position:absolute; left:200px; top:0; width:200px; height:90px; z-index:1 }
			${layout}
			${selector} { content:""; position:absolute; inset:0; background:#0055cc; pointer-events:none; z-index:1; ${rules} }
		` });
		const titles = frame.locator('.ph-stage [data-anchor="heading"]');
		await expect(titles).toHaveCount(2);
		await titles.evaluateAll((nodes) => {
			for (const title of nodes) {
				const parent = document.createElement('div');
				parent.className = 'wrap';
				title.before(parent);
				parent.append(title);
				title.setAttribute('style', 'position:absolute;inset:0;width:200px;height:90px;font:36px/1.2 sans-serif;background:#cd3000;color:white');
				title.textContent = '목표';
				for (const name of ['zero', 'clipped', 'under', 'beside']) {
					const sibling = document.createElement('div');
					sibling.className = name;
					parent.append(sibling);
				}
			}
		});
		await page.locator('[data-slot="covered-frame-cover"]').focus();
		await page.keyboard.press('ArrowRight');
		await expect.poll(() => page.evaluate(() => window.__maskReports.length)).toBe(1);
		const mark = frame.locator('[data-morph-anchor="mark"][data-morph-side="leaving"]');
		const x = await mark.evaluate((el) => el.getBoundingClientRect().left);
		for (const delta of [0, 1, 499]) {
			await advance(frame, delta);
			const pixels = PNG.sync.read(await page.screenshot({ clip: { x: 120, y: 160, width: 200, height: 90 } }));
			let covered = 0;
			for (let i = 0; i < pixels.data.length; i += 4) {
				const [r, g, b] = pixels.data.subarray(i, i + 3);
				if (r === 0 && g === 85 && b === 204) covered++;
			}
			expect(covered).toBe(width * 90);
		}
		expect(await mark.evaluate((el) => el.getBoundingClientRect().left)).toBeLessThan(x);
		expect(await page.evaluate(() => window.__maskReports)).toMatchObject([{
			actual: 'morph', matched: width ? ['mark'] : ['heading', 'mark'],
			excluded: width ? [{ name: 'heading', reason: expect.stringMatching(selector.includes('::') ? /가상 요소/ : /다른 요소의 그림/) }] : []
		}]);
		await expect(frame.locator('[data-morph-anchor="heading"]')).toHaveCount(width ? 0 : 2);
		await expect(titles.first()).toHaveCSS('opacity', width ? '1' : '0');
		await page.keyboard.press('ArrowLeft');
		await expect(frame.locator('.ph-morph')).toHaveCount(0);
		await expect(titles.first()).toHaveCSS('opacity', '1');
	});
}
