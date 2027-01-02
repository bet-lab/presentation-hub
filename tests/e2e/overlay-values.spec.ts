/** 테마 위에 덧씌운 값이 발표, 발표자 보기, 캡처, PDF, 구운 파일에서 같은 자리와 크기로 걸리는지 본다. */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Frame, type Page } from '@playwright/test';
import { bake, offline, ready } from '../helpers/baked-deck.ts';
import { copyExampleContent, HUB, tempDir } from '../helpers/build.ts';
import { cleanAll } from '../helpers/clean-all.ts';
import { run } from '../helpers/hub-commands.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { COVER, putOverlayDecks, STEPS, STOP } from '../helpers/overlay-deck.ts';
import { drawPdf, pixelDifference, readPdf } from '../helpers/pdf.ts';

const TOKEN = '0123456789abcdef0123456789abcdef';
const STOPS = 9;

let content: Awaited<ReturnType<typeof copyExampleContent>>;
let work: Awaited<ReturnType<typeof tempDir>>;
let hub: Hub;

test.use({ viewport: { width: 1280, height: 800 } });
test.beforeAll(async () => {
	test.setTimeout(120_000);
	content = await copyExampleContent();
	work = await tempDir('ph-overlay-');
	await putOverlayDecks(content.root);
	hub = await startHub({ content: content.root });
});
test.afterAll(async () => {
	await hub?.close();
	await cleanAll([content?.cleanup, work?.cleanup].filter((clean) => clean !== undefined));
});

/** 보이는 요소 하나. 자리와 크기는 덱의 논리 px 이다 */
type Drawn = { name: string; box: number[]; size: string; weight: string; family: string; align: string };

/** 지금 구간의 모든 요소를 문서 차례로 읽는다. 쪽 틀도 든다. 장면 시각으로 맥박치는 표지는 뺀다 */
const read = (view: Page | Frame): Promise<Drawn[]> => view.evaluate(() => {
	const root = document.querySelector('.ph-stage:not([inert]) .ph-theme');
	if (!root) return [];
	const all = [...root.querySelectorAll('*:not(.pulse)'), ...(root.shadowRoot?.querySelectorAll('.ph-page-frame, .ph-page-frame *') ?? [])];
	const stage = root.getBoundingClientRect();
	const scale = stage.width / 1280;
	return all.map((element) => {
		const { x, y, width, height } = element.getBoundingClientRect();
		const { fontSize, fontWeight, fontFamily, textAlign } = getComputedStyle(element);
		return {
			// 스코프를 가르는 Svelte 의 클래스는 뺀다
			name: `${element.localName}.${[...element.classList].find((name) => !name.startsWith('svelte-')) ?? ''}`,
			box: [(x - stage.x) / scale, (y - stage.y) / scale, width / scale, height / scale],
			size: fontSize, weight: fontWeight, family: fontFamily, align: textAlign
		};
	});
});

/** 0.5px 넘게 다르거나 글자가 다른 요소 */
const unlike = (actual: Drawn[], expected: Drawn[]): string[] => {
	if (actual.length !== expected.length) return [`요소 ${actual.length}개, ${expected.length}개`];
	return expected.flatMap(({ box, ...text }, index) => {
		const { box: other, ...letters } = actual[index]!;
		const same = box.every((value, at) => Math.abs(value - other[at]!) <= 0.5) && JSON.stringify(letters) === JSON.stringify(text);
		return same ? [] : [`${JSON.stringify(actual[index])} ≠ ${JSON.stringify(expected[index])}`];
	});
};

const open = async (page: Page, path: string): Promise<void> => {
	await page.goto('about:blank');
	await page.goto(hub.url + path);
	await ready(page);
};
const seek = (page: Page, at: number): Promise<void> => page.evaluate(async (stop) => {
	await window.__deck.seek(stop);
	await window.__deck.ready();
}, at);
const active = '.ph-stage:not([inert])';
const PRESENT = `/decks/overlay/present#s=${TOKEN}&at=0`;

/** 발표 화면의 모든 자리. 처음 여는 시험이 한 번 읽는다 */
let shown: Drawn[][] | undefined;
async function presented(page: Page): Promise<Drawn[][]> {
	if (shown) return shown;
	await open(page, PRESENT);
	expect(await page.evaluate(() => window.__deck.stops())).toBe(STOPS);
	const rows: Drawn[][] = [];
	for (let at = 0; at < STOPS; at++) {
		await seek(page, at);
		rows.push(await read(page));
	}
	return (shown = rows);
}

const one = (drawn: Drawn[], name: string, index = 0): Drawn => {
	const found = drawn.filter((element) => element.name === name)[index];
	if (!found) throw new Error(`${name} 요소가 없다`);
	return found;
};

test('적은 글꼴·굵기·크기·자리·폭·단 비율이 발표 화면에 걸린다', async ({ page }) => {
	const stops = await presented(page);
	const cover = one(stops[STOP.cover]!, 'h1.');
	expect(cover).toMatchObject({ size: '72px', weight: '400', family: expect.stringContaining('night-field__body') });
	// 글자 값은 요점의 표지와 나뉜 글 요소에 걸린다
	const [heading, item, image] = [one(stops[STOP.columns]!, 'h2.'), one(stops[STOP.columns]!, 'span.', 1), one(stops[STOP.columns]!, 'img.')];
	// 테마의 슬라이드 제목은 36px, 본문은 28px 이다
	expect(Number.parseFloat(heading.size)).toBeCloseTo(39.6, 3);
	expect(item).toMatchObject({ size: '30px', weight: '300', family: expect.stringContaining('night-field__heading') });
	expect(Number.parseFloat(one(stops[STOP.columns]!, 'span.').size)).toBeCloseTo(30.8, 3);
	expect(image.box[2]).toBeCloseTo(300, 1);
	// 설명은 폭을 바꾼 그림의 바로 아래로 따라온다
	const caption = one(stops[STOP.columns]!, 'figcaption.');
	expect(caption.box[1]! - (image.box[1]! + image.box[3]!)).toBeGreaterThan(0);
	expect(caption.box[1]! - (image.box[1]! + image.box[3]!)).toBeLessThanOrEqual(24);
	const [left, right] = [one(stops[STOP.columns]!, 'div.column'), one(stops[STOP.columns]!, 'div.column', 1)];
	expect(left.box[2]! / right.box[2]!).toBeCloseTo(2, 2);
	expect(one(stops[STOP.number]!, 'span.value').size).toBe('220px');
	expect(one(stops[STOP.boxes]!, 'h1.box').size).toBe('48px');
	expect(one(stops[STOP.boxes]!, 'div.box').box).toEqual([280, 240, 500, 200].map((value) => expect.closeTo(value, 1)));
	expect(one(stops[STOP.picture]!, 'img.').box[2]).toBeCloseTo(900, 1);

	// 옮기지 않은 자리와의 차이는 적은 만큼이다
	await open(page, PRESENT);
	const heads = page.locator(active + ' h1');
	const moved = await heads.boundingBox();
	const still = await heads.evaluate((element: HTMLElement) => {
		element.style.setProperty('translate', 'none', 'important');
		const { x, y } = element.getBoundingClientRect();
		element.style.removeProperty('translate');
		return { x, y };
	});
	expect([moved!.x - still.x, moved!.y - still.y]).toEqual([40, -30].map((value) => expect.closeTo(value, 1)));
});

test('진행도에 따라 바뀌는 제목은 모든 멈춤점에서 목록에 적은 크기다', async ({ page }) => {
	await open(page, `/decks/overlay/present#s=${TOKEN}&at=${STOP.steps}`);
	const heading = page.locator(active + ' h2');
	const check = async (step: number) => {
		await ready(page);
		await expect(heading).toHaveText(STEPS[step]!);
		await expect(heading).toHaveCSS('font-size', '64px');
		await expect(heading).toHaveCSS('text-align', 'right');
	};
	await check(0);
	for (const step of [1, 2]) {
		await page.keyboard.press('ArrowRight');
		await check(step);
	}
	for (const step of [1, 0]) {
		await page.keyboard.press('ArrowLeft');
		await check(step);
	}
});

test('16:10 덱의 16:9 구간은 가운데 놓이고 쪽 번호는 덱의 비율에 그린다', async ({ page }) => {
	const stops = await presented(page);
	const fit = one(stops[STOP.columns]!, 'div.ph-fit');
	expect(fit.box).toEqual([0, 40, 1280, 720].map((value) => expect.closeTo(value, 1)));
	expect(stops[STOP.cover]!.some(({ name }) => name === 'div.ph-fit')).toBe(false);
	const number = (at: number) => one(stops[at]!, 'div.ph-page-number');
	expect(number(STOP.columns).box).toEqual(number(STOP.cover).box.map((value) => expect.closeTo(value, 1)));
});

test('캡처와 발표자 보기는 발표 화면과 0.5px 안에서 같다', async ({ page, context }) => {
	test.setTimeout(90_000);
	const expected = await presented(page);
	await open(page, '/decks/overlay/capture');
	expect(await page.evaluate(() => window.__deck.missing())).toEqual([]);
	for (let at = 0; at < STOPS; at++) {
		await seek(page, at);
		expect(unlike(await read(page), expected[at]!), `캡처 ${at}번`).toEqual([]);
	}
	await open(page, PRESENT);
	const presenter = await context.newPage();
	await presenter.goto(`${hub.url}/decks/overlay/presenter#presenter&s=${TOKEN}`);
	const now = await (await presenter.waitForSelector('.ph-presenter-now iframe')).contentFrame();
	if (!now) throw new Error('지금 화면의 문서가 없다');
	for (let at = 0; at < STOPS; at++) {
		await seek(page, at);
		await expect.poll(async () => unlike(await read(now), expected[at]!), { message: `발표자 보기 ${at}번` }).toEqual([]);
	}
	await presenter.close();
});

test('구운 HTML은 네트워크 없이 같은 글꼴과 자리로 그린다', async ({ page }) => {
	test.setTimeout(120_000);
	const expected = await presented(page);
	const check = await offline(page, await bake(work.dir, 'overlay', 'inline', content.root));
	for (let at = 0; at < STOPS; at++) {
		await seek(page, at);
		expect(unlike(await read(page), expected[at]!), `${at}번`).toEqual([]);
	}
	// 덱이 글꼴을 바꿔도 테마가 싣는 두 가족을 모두 읽었다
	const loaded = await page.evaluate(() => [...document.fonts].filter(({ status }) => status === 'loaded').map(({ family }) => family.replaceAll(/["']/g, '')));
	expect(new Set(loaded)).toEqual(new Set(['night-field__body', 'night-field__heading']));
	check();
});

test('PDF의 쪽은 발표 화면과 같다', async ({ page, browserName }) => {
	test.setTimeout(180_000);
	const expected = await presented(page);
	await open(page, PRESENT);
	const shots: Buffer[] = [];
	for (let at = 0; at < STOPS; at++) {
		await seek(page, at);
		shots.push(await page.screenshot());
	}
	const out = join(work.dir, `overlay-${browserName}.pdf`);
	const printed = await run(process.execPath, ['build/pdf.js', 'overlay', '--content', content.root, '--out', out, '--engine', browserName], HUB);
	expect(printed.code, printed.output).toBe(0);
	const bytes = new Uint8Array(await readFile(out));
	const { pages } = await readPdf(bytes);
	expect(pages).toHaveLength(STOPS);
	if (browserName === 'chromium') {
		// 쪽의 단위는 pt 다. 글 조각의 자리와 크기를 CSS px 로 바꿔 견준다
		const text = pages[STOP.cover]!.runs.find((piece) => COVER.startsWith(piece.text));
		const cover = one(expected[STOP.cover]!, 'h1.');
		expect(text?.size).toBeCloseTo(72, 1);
		expect(Math.abs((text?.x ?? 0) - cover.box[0]!)).toBeLessThanOrEqual(0.5);
	}
	const drawn = await drawPdf(page, bytes, 4 / 3);
	for (const [at, png] of drawn.entries()) {
		const difference = pixelDifference(png, shots[at]!, 48, 96);
		expect(difference.luma, `${at}번 ${JSON.stringify(difference)}`).toBeLessThanOrEqual(0.001);
		expect(difference.shift, `${at}번`).toBeLessThanOrEqual(3);
	}
});

test('맞춘 방식이 같은 두 구간은 모핑하고 다르면 교차한다', async ({ page }) => {
	await page.setViewportSize({ width: 1280, height: 720 });
	for (const [from, morphs] of [[0, true], [1, false], [2, true]] as const) {
		await open(page, `/decks/overlay-fits/present#s=${TOKEN}&at=${from}`);
		await page.keyboard.press('ArrowRight');
		// 들어오는 구간이 겹쳐 보이기 시작하면 전환 중이다
		await expect.poll(() => page.locator('.ph-stage').evaluateAll((stages) => stages.filter((stage) => stage instanceof HTMLElement && stage.style.zIndex !== '').length)).toBe(2);
		await expect(page.locator('.ph-morph'), `${from}번에서`).toHaveCount(morphs ? 1 : 0);
	}
});

test('걸지 못한 값은 캡처 창구가 알리고 발표 화면에는 그리지 않는다', async ({ page }) => {
	await open(page, '/decks/overlay-missing/capture');
	expect(await page.evaluate(() => window.__deck.missing())).toEqual([
		{ segment: null, item: null, font: 'gothic' }, { segment: 0, item: 0, font: 'serif' }, { segment: 0, item: 1, font: null }
	]);
	await expect(page.locator(active + ' h1')).toHaveCSS('font-size', '60px');
	await open(page, '/decks/overlay-missing/present');
	// 발표 화면의 단추는 마우스를 움직이기 전까지 투명하다. innerText 는 투명한 글도 세므로 확인한 뒤 뺀다
	for (const button of await page.locator('.ph-control').all()) await expect(button).toHaveCSS('opacity', '0');
	await page.addStyleTag({ content: '.ph-controls { display: none; }' });
	expect(await page.locator('body').innerText()).toBe(await page.locator(active + ' h1').innerText());
});

test('테마를 견줄 때는 덱 전체 글자를 빼고 그 사실을 적는다', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto(hub.url + '/themes?theme=paper-register&deck=overlay');
	await expect(page.getByText('아래 미리보기에는 덱 전체 글자 설정을 반영하지 않습니다')).toBeVisible();
	await page.goto(hub.url + '/themes?theme=paper-register&deck=demo');
	await expect(page.locator('[data-slides] img').first()).toBeVisible();
	await expect(page.getByText('아래 미리보기에는 덱 전체 글자 설정을 반영하지 않습니다')).toHaveCount(0);
	await page.setViewportSize({ width: 1280, height: 800 });
	await open(page, '/decks/overlay/capture?theme=night-field');
	await seek(page, STOP.columns);
	await expect(page.locator(active + ' h2')).toHaveCSS('font-size', '36px');
	// 구간의 값은 그대로 건다
	await expect(page.locator(active + ' li > span').nth(1)).toHaveCSS('font-size', '30px');
});
