import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { copyExampleContent } from '../helpers/build.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { overflowsOf } from '../helpers/overflow.ts';
import { differingPixels, pixelChange } from '../helpers/png.ts';

// 쪽 틀: 무대가 구간의 장면 위에 그리는 쪽 번호와 출처 줄. 덱의 pageFrame 이 켜고, 구간의 pageFrame: false 가 그 구간에서 끈다.
// 예제 덱 pages 는 쪽 틀을 켠 덱이고 정지 자리가 열하나다: 표지(쪽 틀을 껐다), 간지(쪽 번호만), 생명 게임의 패닝 보드 셋(출처 줄),
// 규칙 30 의 두 단(출처 줄, 교차로 들어온다), 큰 숫자(출처 줄), 큰 그림과 차트(쪽 번호만), 규칙 110 의 제목 낱장(출처 줄), 맺음
// 낱장(쪽 번호만). 쪽 번호는 구간의 차례라 표지가 1 을 차지하고 보이는 번호는 2 부터다. 구간은 그 장면의 제목(h1·h2)으로 가린다.
// 제목이 없는 장면은 큰 숫자의 숫자, 큰 그림의 설명으로 가린다.
// 도착 신호와 화면을 견주는 법은 발표 화면의 시험(present.spec.ts)과 같다. 닿아 준비되면 window.__deck.ready() 가 끝나고, 같은 실행
// 안의 두 화면은 한 픽셀도 다르지 않아야 하며, 저장해 둔 기준 이미지와는 그 이미지를 만든 플랫폼에서만 견준다.

const TOKEN = '0123456789abcdef0123456789abcdef';
const LAST = 10;
const COVER = '세포 자동자를 알린 세 편의 글';
const PART = '생명 게임에서 규칙 110까지';
const LIFE = '생명 게임의 규칙은 두 줄이다';
const RULE_30 = '한 줄 규칙 256개에 번호가 붙다';
const COUNT = '256';
const RULE_90 = '규칙 90을 한 칸에서 시작해 펼치면 시에르핀스키 삼각형이 나타난다';
const DENSITY = '세대가 지나도 켜진 칸은 절반 근처에 머문다(%)';
const RULE_110 = '규칙 110은 범용 계산기다';
const CLOSING = '규칙은 짧고, 따라가 본 결과는 길다';
const GARDNER = 'M. Gardner, Mathematical Games, Scientific American 223(4), 120–123 (1970)';
const WOLFRAM = 'S. Wolfram, Statistical mechanics of cellular automata, Rev. Mod. Phys. 55, 601 (1983)';
const COOK = 'M. Cook, Universality in elementary cellular automata, Complex Systems 15(1), 1–40 (2004)';

/** 구간 하나에 그려진 쪽 틀: 쪽 번호와 출처 줄. 쪽 틀이 없으면 둘 다 null 이다 */
type Drawn = { page: string | null; source: string | null };

/** 구간의 제목마다 그 구간의 쪽 틀 */
const FRAMES: Record<string, Drawn> = {
	[COVER]: { page: null, source: null },
	[PART]: { page: '2', source: null },
	[LIFE]: { page: '3', source: GARDNER },
	[RULE_30]: { page: '4', source: WOLFRAM },
	[COUNT]: { page: '5', source: WOLFRAM },
	[RULE_90]: { page: '6', source: null },
	[DENSITY]: { page: '7', source: null },
	[RULE_110]: { page: '8', source: COOK },
	[CLOSING]: { page: '9', source: null }
};

/** 정지 자리마다 보이는 구간의 제목 */
const STOPS: readonly string[] = [COVER, PART, LIFE, LIFE, LIFE, RULE_30, COUNT, RULE_90, DENSITY, RULE_110, CLOSING];

const presentUrl = (base: string, deck: string, at?: number): string =>
	`${base}/decks/${deck}/present${at === undefined ? '' : `#s=${TOKEN}&at=${at}`}`;

/** 닿아 준비될 때까지 기다린다. 준비되지 못했으면 그 까닭으로 던진다 */
const ready = (page: Page): Promise<void> => page.evaluate(() => window.__deck.ready());

/** 발표 주소를 새 문서로 연다. 해시만 다른 주소로 가면 문서를 다시 불러오지 않으므로 빈 문서를 거친다 */
async function open(page: Page, at?: number, base = '', deck = 'pages'): Promise<void> {
	await page.goto('about:blank');
	await page.goto(presentUrl(base, deck, at));
	await ready(page);
}

/** 해시에 적힌 자리. 없으면 null */
const placeOf = (page: Page): Promise<number | null> =>
	page.evaluate(() => {
		const found = /[#&]at=(\d+)(?:&|$)/.exec(location.hash);
		return found === null ? null : Number(found[1]);
	});

/** 키 하나를 누르고, 닿아 준비되면 해시의 자리를 본다 */
async function press(page: Page, key: string, at: number): Promise<void> {
	await page.keyboard.press(key);
	await ready(page);
	expect(await placeOf(page), `${key} 뒤의 자리`).toBe(at);
}

/**
 * 무대 틀 하나의 쪽 틀. layers 는 그 틀의 쪽 틀 층의 수다. 층은 테마 뿌리의 그림자 트리에 든다. onTop 은 층이 그 안에서 장면의
 * 자식을 보이는 slot 뒤의 마지막 요소이고(장면 위에 놓였다), 장면의 자리(테마 뿌리의 자식)에는 섞이지 않았는지다.
 * 층이 없으면 onTop 은 null 이다
 */
type StageFrame = Drawn & { heading: string; inert: boolean; layers: number; onTop: boolean | null };

/** 지금 무대 틀 전부의 쪽 틀(놓인 차례). 보이는 구간과 앞뒤로 숨겨 둔 구간이 모두 든다 */
const stageFrames = (page: Page): Promise<StageFrame[]> =>
	page.evaluate(() =>
		[...document.querySelectorAll<HTMLElement>('.ph-stage')].map((stage) => {
			const tree = stage.querySelector(':scope > .ph-theme')?.shadowRoot ?? null;
			const layers = [...(tree?.querySelectorAll('.ph-page-frame') ?? [])];
			const layer = layers[0];
			return {
				heading: (stage.querySelector('h1, h2') ?? stage.querySelector('.value, figcaption'))?.textContent ?? '',
				inert: stage.hasAttribute('inert'),
				layers: layers.length,
				onTop:
					layer === undefined
						? null
						: tree?.firstElementChild?.localName === 'slot' && tree.lastElementChild === layer && stage.querySelector('.ph-page-frame') === null,
				page: layer?.querySelector('.ph-page-number')?.textContent ?? null,
				source: layer?.querySelector('.ph-page-source')?.textContent ?? null
			};
		})
	);

/** 무대 틀마다 제 구간의 쪽 틀이 그려졌고, 보이는 구간이 want 인지 본다 */
async function expectFrames(page: Page, want: string, frames: Record<string, Drawn>, where: string): Promise<void> {
	const stages = await stageFrames(page);
	const told = `${where}: ${JSON.stringify(stages)}`;
	expect(stages.filter((s) => !s.inert).map((s) => s.heading), told).toEqual([want]);
	for (const stage of stages) {
		const frame = frames[stage.heading];
		expect({ page: stage.page, source: stage.source }, told).toEqual(frame);
		// 쪽 틀이 있는 구간에는 층이 하나이고 장면 위에 놓인다. 없는 구간에는 층이 없다
		expect([stage.layers, stage.onTop], told).toEqual(frame?.page === null ? [0, null] : [1, true]);
	}
}

/** 화면을 통째로 다시 그리게 한 뒤 찍는다(합성기가 들고 있던 면의 래스터 차이를 걷는다. 발표 화면의 시험과 같다) */
async function repainted(page: Page): Promise<Buffer> {
	await page.evaluate(async () => {
		const frame = (): Promise<void> => new Promise((resolve) => requestAnimationFrame(() => resolve()));
		document.body.style.setProperty('visibility', 'hidden');
		await frame();
		await frame();
		document.body.style.removeProperty('visibility');
		await frame();
		await frame();
	});
	return page.screenshot();
}

/** 다시 그리기가 걷어도 되는 차이의 상한(밝기 몇 단계, 픽셀 몇십 개). 넘으면 합성기가 낡은 면을 보인 것이다 */
const REPAINT_LIMIT = { pixels: 128, channel: 4 };

/** 선 화면을 다시 그린 뒤 찍는다. 다시 그리기 전후의 차이가 상한 안인지도 본다 */
async function shot(page: Page): Promise<Buffer> {
	const before = await page.screenshot();
	const after = await repainted(page);
	const change = pixelChange(before, after);
	expect(change.pixels, `다시 그리기 전후: ${JSON.stringify(change)}`).toBeLessThanOrEqual(REPAINT_LIMIT.pixels);
	expect(change.channel, `다시 그리기 전후: ${JSON.stringify(change)}`).toBeLessThanOrEqual(REPAINT_LIMIT.channel);
	return after;
}

/** 저장해 둔 기준 이미지를 만든 플랫폼. 프로젝트마다 하나다 */
const BASELINE_PLATFORM: Record<string, string> = { chrome: 'linux', webkit: 'darwin' };

/** 자리 at 의 기준 이미지와 견준다. 그 이미지를 만든 플랫폼이 아니면 건너뛴다 */
async function expectBaseline(page: Page, info: TestInfo, at: number): Promise<void> {
	if (BASELINE_PLATFORM[info.project.name] !== process.platform) return;
	await expect(page).toHaveScreenshot(`pages-stop-${at + 1}.png`, { animations: 'allow', maxDiffPixelRatio: 0.001 });
}

/** 문서의 콘솔 오류와 잡히지 않은 예외를 모은다 */
function watchErrors(page: Page): string[] {
	const errors: string[] = [];
	page.on('console', (message) => {
		if (message.type() === 'error') errors.push(`console: ${message.text()}`);
	});
	page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
	return errors;
}

/** 줄 하나의 자리와 글자. 자리는 논리 캔버스 px 다. box 는 줄의 상자, text 는 그 안의 글이 차지한 자리다 */
type Line = {
	box: { left: number; right: number; bottom: number };
	text: { left: number; right: number; top: number; bottom: number };
	size: string;
	color: string;
	family: string;
};

/** 테마의 값을 계산해 읽은 것. 이름마다 그 값을 건 요소의 계산된 값이다 */
type ThemeValues = { left: number; right: number; family: string; number: { bottom: number; size: string; color: string }; source: { bottom: number; size: string; color: string } };

/**
 * 보이는 구간의 쪽 번호 줄과 출처 줄을 재고, 같은 테마 뿌리에서 테마 계약의 값을 읽는다. tweak 을 주면 재기 전에 그 이름들을
 * 테마 뿌리에 덮어쓴다(테마가 다른 값을 준 것과 같다)
 */
const measure = (page: Page, tweak: Record<string, string> = {}): Promise<{ number: Line; source: Line; theme: ThemeValues }> =>
	page.evaluate(
		({ tweak, width }) => {
			const stage = [...document.querySelectorAll<HTMLElement>('.ph-stage')].find((s) => !s.hasAttribute('inert'));
			const theme = stage?.querySelector<HTMLElement>(':scope > .ph-theme');
			const number = theme?.shadowRoot?.querySelector<HTMLElement>('.ph-page-number');
			const source = theme?.shadowRoot?.querySelector<HTMLElement>('.ph-page-source');
			if (stage === undefined || theme === null || theme === undefined || number === null || number === undefined || source === null || source === undefined) {
				throw new Error('보이는 구간에 쪽 번호 줄과 출처 줄이 없다');
			}
			for (const [name, value] of Object.entries(tweak)) theme.style.setProperty(name, value);
			const canvas = stage.getBoundingClientRect();
			const scale = canvas.width / width;
			const x = (n: number): number => Math.round(((n - canvas.left) / scale) * 100) / 100;
			const y = (n: number): number => Math.round(((n - canvas.top) / scale) * 100) / 100;
			const line = (el: HTMLElement) => {
				const box = el.getBoundingClientRect();
				const range = document.createRange();
				range.selectNodeContents(el);
				const text = range.getBoundingClientRect();
				const style = getComputedStyle(el);
				return {
					box: { left: x(box.left), right: x(box.right), bottom: y(box.bottom) },
					text: { left: x(text.left), right: x(text.right), top: y(text.top), bottom: y(text.bottom) },
					size: style.fontSize,
					color: style.color,
					family: style.fontFamily
				};
			};
			// 테마가 정한 값은 같은 테마 뿌리에 잠깐 둔 요소의 계산된 값으로 읽는다
			const probe = document.createElement('span');
			theme.append(probe);
			const read = (css: string) => {
				probe.style.cssText = `position: absolute; ${css}`;
				return getComputedStyle(probe);
			};
			const px = (value: string): number => Number.parseFloat(value);
			const values = {
				left: px(read('left: var(--layout-margin-left)').left),
				right: px(read('right: var(--layout-margin-right)').right),
				family: read('font-family: var(--font-sans)').fontFamily,
				number: {
					bottom: px(read('bottom: var(--layout-page-number-bottom)').bottom),
					size: read('font-size: var(--layout-page-number-font-size)').fontSize,
					color: read('color: var(--layout-page-number-color)').color
				},
				source: {
					bottom: px(read('bottom: var(--layout-source-bottom)').bottom),
					size: read('font-size: var(--layout-source-font-size)').fontSize,
					color: read('color: var(--layout-source-color)').color
				}
			};
			probe.remove();
			return { number: line(number), source: line(source), theme: values };
		},
		{ tweak, width: 1280 }
	);

test.describe('예제 덱 pages 의 쪽 틀', () => {
	test('쪽 번호가 구간의 차례를 따르고, 쪽 틀을 끈 구간에는 쪽 틀이 없다', async ({ page }) => {
		const errors = watchErrors(page);
		await open(page);
		expect(await page.evaluate(() => window.__deck.stops())).toBe(LAST + 1);
		await expectFrames(page, STOPS[0] ?? '', FRAMES, '자리 0');
		// 앞으로 끝까지, 다시 처음까지. 구간이 바뀌어도(교차 전환 포함) 틀마다 제 구간의 쪽 틀이다
		for (let at = 1; at <= LAST; at++) {
			await press(page, 'ArrowRight', at);
			await expectFrames(page, STOPS[at] ?? '', FRAMES, `자리 ${at}`);
			expect(await overflowsOf(page.mainFrame(), 720), `자리 ${at}`).toEqual([]);
		}
		for (let at = LAST - 1; at >= 0; at--) {
			await press(page, 'ArrowLeft', at);
			await expectFrames(page, STOPS[at] ?? '', FRAMES, `돌아온 자리 ${at}`);
		}
		// 해시로 바로 열어도 같다
		for (const at of [7, 2, 9, 0, 5, 10]) {
			await open(page, at);
			await expectFrames(page, STOPS[at] ?? '', FRAMES, `바로 연 자리 ${at}`);
		}
		expect(errors).toEqual([]);
	});

	test('쪽 틀을 켜지 않은 덱에는 쪽 틀 층이 없다', async ({ page }) => {
		for (const at of [0, 4, 8]) {
			await open(page, at, '', 'demo');
			await expect(page.locator('.ph-page-frame')).toHaveCount(0);
		}
	});

	test('쪽 번호와 출처 줄이 테마가 정한 자리와 글자로 그려지고, 테마의 값을 바꾸면 따라 바뀐다', async ({ page }) => {
		await open(page, 5);
		const { number, source, theme } = await measure(page);
		const near = (got: number, want: number, what: string): void => expect(Math.abs(got - want), `${what}: ${got} 대 ${want}`).toBeLessThanOrEqual(0.5);
		// 기본 테마: 두 줄 모두 좌우 바깥 여백 사이, 아래 가장자리에서 테마가 정한 만큼 위다
		for (const [name, line, want] of [['쪽 번호', number, theme.number], ['출처 줄', source, theme.source]] as const) {
			near(line.box.left, theme.left, `${name}의 왼쪽`);
			near(line.box.right, 1280 - theme.right, `${name}의 오른쪽`);
			near(line.box.bottom, 720 - want.bottom, `${name}의 아래`);
			expect([line.size, line.color, line.family], name).toEqual([want.size, want.color, theme.family]);
		}
		// 기본 테마는 쪽 번호를 끝(오른쪽)에, 출처 줄을 처음(왼쪽)에 맞춘다
		near(number.text.right, 1280 - theme.right, '쪽 번호 글의 오른쪽');
		near(source.text.left, theme.left, '출처 줄 글의 왼쪽');
		// 한 줄에 놓여도 출처 줄과 쪽 번호가 겹치지 않는다
		expect(source.text.right, JSON.stringify({ number, source })).toBeLessThan(number.text.left);

		// 테마가 여덟 이름에 다른 값을 주면 그 값대로 그린다
		const changed = await measure(page, {
			'--layout-page-number-align': 'start',
			'--layout-page-number-bottom': '100px',
			'--layout-page-number-font-size': '32px',
			'--layout-page-number-color': 'rgb(200, 0, 0)',
			'--layout-source-align': 'end',
			'--layout-source-bottom': '200px',
			'--layout-source-font-size': '24px',
			'--layout-source-color': 'rgb(0, 0, 200)'
		});
		near(changed.number.text.left, theme.left, '바꾼 쪽 번호 글의 왼쪽');
		near(changed.number.box.bottom, 620, '바꾼 쪽 번호의 아래');
		expect([changed.number.size, changed.number.color]).toEqual(['32px', 'rgb(200, 0, 0)']);
		near(changed.source.text.right, 1280 - theme.right, '바꾼 출처 줄 글의 오른쪽');
		near(changed.source.box.bottom, 520, '바꾼 출처 줄의 아래');
		expect([changed.source.size, changed.source.color]).toEqual(['24px', 'rgb(0, 0, 200)']);
	});

	test('쪽 틀이 든 정지 자리도 건너뛰어 선 화면과 이전으로 돌아온 화면이 같고, 기준 이미지와 같다', async ({ page }, info) => {
		// 건너뛰기: 자리마다 해시로 바로 연다
		const skipped: Buffer[] = [];
		for (let at = 0; at <= LAST; at++) {
			await open(page, at);
			await expectBaseline(page, info, at);
			skipped.push(await shot(page));
		}
		// 이전: 끝 자리에서 한 자리씩 돌아온다. 건너뛰어 선 화면과 한 픽셀도 다르지 않다
		await open(page, LAST);
		for (let at = LAST - 1; at >= 0; at--) {
			await press(page, 'ArrowLeft', at);
			const reference = skipped[at];
			if (reference === undefined) throw new Error(`자리 ${at} 의 화면이 없다`);
			expect(differingPixels(await shot(page), reference), `돌아온 자리 ${at}`).toBe(0);
		}
		// 앞으로 끝까지 갔다가 Home 으로 건너뛰어도 첫 자리의 화면이 같다
		for (let at = 1; at <= LAST; at++) await press(page, 'ArrowRight', at);
		await press(page, 'Home', 0);
		const first = skipped[0];
		if (first === undefined) throw new Error('자리 0 의 화면이 없다');
		expect(differingPixels(await shot(page), first), '끝까지 갔다가 돌아온 자리 0').toBe(0);
	});
});

test.describe('구간의 순서와 긴 출처 줄', () => {
	let hub: Hub;
	let cleanup: () => Promise<void>;

	const LONG = '국가통계포털 지역별 고용조사 원자료와 행정구역별 주민등록 연앙인구를 시군구 단위로 이어 붙여 계산했다. 2015년 이전의 값은 당시의 행정구역 기준이라 그 뒤의 값과 곧바로 견주기 어렵다';
	const ONE = '맺음이 앞으로 온 낱장';
	const TWO = '둘째 낱장';
	const HIDDEN = '쪽 틀을 끈 낱장';
	const FOUR = '출처가 긴 낱장';

	// pages 덱의 구간을 섞은 덱. 쪽 번호는 구간의 id 나 내용이 아니라 놓인 차례를 따른다
	const SHUFFLED = {
		v: 1,
		id: 'shuffled',
		title: '차례를 바꾼 덱',
		canvas: { w: 1280, h: 720 },
		theme: 'default',
		pageFrame: true,
		segments: [
			{ id: 'closing', scene: 'title', sceneVersion: 1, seed: 5, props: { title: ONE }, beats: [] },
			{ id: 'rule-110', scene: 'title', sceneVersion: 1, seed: 4, props: { title: TWO }, beats: [], source: COOK },
			{ id: 'cover', scene: 'title', sceneVersion: 1, seed: 1, props: { title: HIDDEN }, beats: [], source: GARDNER, pageFrame: false },
			{ id: 'long', scene: 'title', sceneVersion: 1, seed: 3, props: { title: FOUR }, beats: [], source: LONG }
		]
	};

	test.beforeAll(async () => {
		const content = await copyExampleContent();
		cleanup = content.cleanup;
		await mkdir(join(content.root, 'decks', 'shuffled'), { recursive: true });
		await writeFile(join(content.root, 'decks', 'shuffled', 'deck.json'), `${JSON.stringify(SHUFFLED, null, 2)}\n`);
		const footer = {
			...SHUFFLED, id: 'footer', firstPage: 11, footer: { text: '겨울 강의', date: '12월 31일' },
			segments: [SHUFFLED.segments[2], { ...SHUFFLED.segments[0], skip: true }, SHUFFLED.segments[3], { ...SHUFFLED.segments[1], source: '책' }]
		};
		await mkdir(join(content.root, 'decks', 'footer'), { recursive: true });
		await writeFile(join(content.root, 'decks', 'footer', 'deck.json'), JSON.stringify(footer));
		hub = await startHub({ content: content.root });
	});

	test.afterAll(async () => {
		await hub?.close();
		await cleanup?.();
	});

	test('표시 번호로 두 창에서 이동하고, 긴 바닥글과 출처는 번호 자리를 남긴다', async ({ page }) => {
		await open(page, 0, hub.url, 'footer');
		const live = page.locator('.ph-stage:not([inert])');
		await expect(live.locator('.ph-page-frame')).toHaveCount(0);
		const [view] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
		try {
			await expect(view.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', { timeout: 30_000 });
			await view.keyboard.type('12');
			await view.keyboard.press('Enter');
			await expect(live.locator('.ph-page-number')).toHaveText('12');
			await expect(view.locator('.ph-presenter-place-now')).toHaveText('2');
			await expect(live.locator('.ph-page-footer')).toHaveText('겨울 강의 · 12월 31일');
			await expect(live.locator('.ph-page-source')).toHaveText(LONG);
			const [line, source, number] = await Promise.all(['footer', 'source', 'number'].map((name) =>
				live.locator('.ph-page-' + name).evaluate((el) => {
					const range = document.createRange();
					range.selectNodeContents(el);
					return range.getBoundingClientRect().toJSON();
				})));
			expect(line.bottom).toBeLessThanOrEqual(source.top + 1);
			expect(Math.max(line.right, source.right)).toBeLessThan(number.left);
			await page.keyboard.type('13');
			await page.keyboard.press('Enter');
			await expect(live.locator('.ph-page-number')).toHaveText('13');
			const [short, credit, last] = await Promise.all(['footer', 'source', 'number'].map((name) =>
				live.locator('.ph-page-' + name).evaluate((el) => {
					const range = document.createRange();
					range.selectNodeContents(el);
					return range.getBoundingClientRect().toJSON();
				})));
			expect(credit.y).toBeCloseTo(short.y, 0);
			expect(credit.left).toBeCloseTo(source.left, 0);
			expect(credit.bottom).toBeCloseTo(source.bottom, 0);
			expect(short.left - credit.right).toBeGreaterThanOrEqual(24 * (await live.evaluate(el => el.getBoundingClientRect().width)) / 1280);
			expect(last.left).toBeCloseTo(number.left, 0);
			await page.keyboard.type('11');
			await press(page, 'Enter', 0);
			await expect(live.locator('.ph-page-frame')).toHaveCount(0);
		} finally {
			await view.close();
		}
	});

	test('구간의 순서를 바꾸면 쪽 번호가 따라 바뀌고, 쪽 틀을 끈 구간도 번호를 차지한다', async ({ page }) => {
		const frames: Record<string, Drawn> = {
			[ONE]: { page: '1', source: null },
			[TWO]: { page: '2', source: COOK },
			// 끈 구간에 적어 둔 출처 줄도 그리지 않는다
			[HIDDEN]: { page: null, source: null },
			[FOUR]: { page: '4', source: LONG }
		};
		const stops = [ONE, TWO, HIDDEN, FOUR];
		await open(page, 0, hub.url, 'shuffled');
		await expectFrames(page, ONE, frames, '자리 0');
		for (let at = 1; at < stops.length; at++) {
			await press(page, 'ArrowRight', at);
			await expectFrames(page, stops[at] ?? '', frames, `자리 ${at}`);
		}
	});

	test('긴 출처 줄은 줄을 바꿔 위로 자라고, 쪽 번호와 겹치지 않으며 캔버스 밖으로 나가지 않는다', async ({ page }) => {
		await open(page, 3, hub.url, 'shuffled');
		const { number, source, theme } = await measure(page);
		const told = JSON.stringify({ number, source });
		// 두 줄 이상이다(글의 높이가 한 줄 높이의 한 배 반을 넘는다)
		expect(source.text.bottom - source.text.top, told).toBeGreaterThan(Number.parseFloat(source.size) * 1.4 * 1.5);
		// 아래 끝은 그대로이고 위로 자란다
		expect(Math.abs(source.box.bottom - (720 - theme.source.bottom)), told).toBeLessThanOrEqual(0.5);
		// 쪽 번호의 자리를 남긴다
		expect(source.text.right, told).toBeLessThan(number.text.left);
		expect(source.text.left, told).toBeGreaterThanOrEqual(theme.left - 0.5);
		expect(source.text.top, told).toBeGreaterThan(0);
	});
});
