import { expect, test, type BrowserContext, type Page, type Route, type TestInfo } from '@playwright/test';
import type { DeckListJson } from '../../src/slices/deck-catalog/index.ts';
import type { DeckWindow } from '../../src/slices/stage/index.ts';
import { axe } from '../helpers/hub-screen.ts';

// 발표자 보기(/decks/<id>/presenter). 발표 화면(/decks/<id>/present)이 정본이고, 발표자 보기는 받은 자리와 시간을 그린다. 허브에서는
// 두 창이 세션 토큰을 이름에 넣은 BroadcastChannel 로 잇는다. 예제 덱(demo)은 정지 자리가 아홉이다.
// 발표 화면의 도착 신호는 캡처 창구의 ready() 이고, 해시의 at 은 그보다 먼저 적힌다. 발표자 보기는 받은 자리를 「지금 자리 / 전체」로
// 적는다(1 부터 센다). 고정 시간을 기다리는 곳은 「아무것도 더 오지 않는지」를 보는 자리뿐이다.

declare global {
	interface Window {
		__deck: DeckWindow;
		__spy?: { seen: unknown[]; channel: BroadcastChannel };
	}
}

const TOKEN = '0123456789abcdef0123456789abcdef';
const OTHER = 'fedcba9876543210fedcba9876543210';
const TITLE = '작은 규칙이 만드는 무늬';
const STOPS = 9;
/** 예제 덱의 정지 자리마다 그 슬라이드의 번호. 첫 슬라이드에 넷, 넷째 슬라이드에 셋이 있다 */
const SLIDES = [1, 1, 1, 1, 2, 3, 4, 4, 4];
// 발표자 보기가 끊긴 것을 알아채고(조용함 3 초) 다시 잇는(1 초마다 알림) 데 걸리는 시간을 넉넉히 잡는다
const LINK_WAIT = { timeout: 10_000 };

const stageUrl = (token: string, at = 0, deck = 'demo'): string => `/decks/${deck}/present#s=${token}&at=${at}`;
const presenterUrl = (token: string, deck = 'demo'): string => `/decks/${deck}/presenter#presenter&s=${token}`;
const channelOf = (token: string): string => `ph-presenter-link-${token}`;

const ready = (page: Page): Promise<void> => page.evaluate(() => window.__deck.ready());

/** 발표 화면을 새 문서로 열고 닿을 때까지 기다린다 */
async function openStage(page: Page, token = TOKEN, at = 0): Promise<void> {
	await page.goto('about:blank');
	await page.goto(stageUrl(token, at));
	await ready(page);
}

/** 해시에 적힌 자리. 없으면 null */
const placeOf = (page: Page): Promise<number | null> =>
	page.evaluate(() => {
		const found = /[#&]at=(\d+)(?:&|$)/.exec(location.hash);
		return found === null ? null : Number(found[1]);
	});

const view = (presenter: Page) => presenter.locator('main.ph-presenter');
const overviewButton = (presenter: Page) => presenter.getByRole('button', { name: '전체 보기', exact: true });
const tiles = (presenter: Page) => presenter.locator('.ph-overview-tile');

/** 발표자 보기가 발표 화면과 이어질 때까지 기다린다 */
const linked = (presenter: Page): Promise<void> => expect(view(presenter)).toHaveAttribute('data-link', 'linked', LINK_WAIT);

/** 발표 화면에서 P 로 발표자 보기를 연다(발표 화면이 연 창) */
async function openByKey(stage: Page): Promise<Page> {
	const [presenter] = await Promise.all([stage.waitForEvent('popup'), stage.keyboard.press('p')]);
	await presenter.setViewportSize({ width: 1440, height: 900 });
	await linked(presenter);
	return presenter;
}

/** 발표자 보기의 주소를 같은 브라우저의 새 창에서 연다(발표 화면이 열지 않은 창. 허브는 채널로 잇는다) */
async function openByUrl(context: BrowserContext, token = TOKEN): Promise<Page> {
	const presenter = await context.newPage();
	await presenter.setViewportSize({ width: 1440, height: 900 });
	await presenter.goto(presenterUrl(token));
	await linked(presenter);
	return presenter;
}

/** 두 창이 자리 at 을 가리킨다: 발표 화면의 해시가 at 이고 그 자리에 닿았으며, 발표자 보기가 그 자리의 슬라이드 번호를 적는다 */
async function expectBoth(stage: Page, presenter: Page, at: number): Promise<void> {
	await expect.poll(() => placeOf(stage), { message: '발표 화면의 자리' }).toBe(at);
	await ready(stage);
	await expect(presenter.locator('.ph-presenter-place-now')).toHaveText(String(SLIDES[at]));
	await expect(presenter.locator('.ph-presenter-stop[aria-current="step"]')).toHaveAttribute('data-at', String(at));
}

/** 발표자 보기의 지금 화면과 다음 화면이 그 자리를 다 그렸다 */
async function framesShown(presenter: Page, last = false): Promise<void> {
	await expect(presenter.locator('.ph-presenter-now .ph-presenter-frame')).toHaveAttribute('data-state', 'shown', LINK_WAIT);
	await expect(presenter.locator('.ph-presenter-next .ph-presenter-frame')).toHaveAttribute('data-state', last ? 'end' : 'shown', LINK_WAIT);
}

/** 발표자 보기의 경과 시간(초) */
async function clockSeconds(presenter: Page): Promise<number> {
	const text = (await presenter.locator('.ph-presenter-clock').textContent()) ?? '';
	return text.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
}

/** 찍을 때마다 다른 두 시계의 글을 숨긴다 */
const hideClocks = (presenter: Page): Promise<void> =>
	presenter.locator('.ph-presenter-clock, .ph-presenter-wall').evaluateAll((all) => {
		for (const el of all) if (el instanceof HTMLElement) el.style.visibility = 'hidden';
	});

/** 아직 넘기지 않은 발표의 시계를 재기 시작한다 */
const startClock = (presenter: Page): Promise<void> => presenter.getByRole('button', { name: '재기 시작', exact: true }).click();

/** 문서 안에 채널 하나를 더 열어, 다른 창들이 보낸 메시지를 모은다 */
const spy = (page: Page, token: string): Promise<void> =>
	page.evaluate((name) => {
		const channel = new BroadcastChannel(name);
		const seen: unknown[] = [];
		channel.onmessage = (e: MessageEvent) => seen.push(e.data);
		window.__spy = { seen, channel };
	}, channelOf(token));

const spied = (page: Page, kind: string): Promise<number> =>
	page.evaluate((t) => (window.__spy?.seen ?? []).filter((m) => typeof m === 'object' && m !== null && Reflect.get(m, 't') === t).length, kind);

/** 문서의 콘솔 오류와 잡히지 않은 예외를 모은다 */
function watchErrors(page: Page): string[] {
	const errors: string[] = [];
	page.on('console', (message) => {
		if (message.type() === 'error') errors.push(`console: ${message.text()}`);
	});
	page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
	return errors;
}

/** 저장해 둔 기준 이미지를 만든 플랫폼. 프로젝트마다 하나다 */
const BASELINE_PLATFORM: Record<string, string> = { chrome: 'linux', webkit: 'darwin' };

test.describe('발표자 보기', () => {
	test('P 로 연 발표자 보기가 지금·다음 화면, 노트, 자리, 경과 시간을 보이고 탭 제목에 덱의 제목이 있다', async ({ page }) => {
		const errors = watchErrors(page);
		await openStage(page);
		await expect(page).toHaveTitle(TITLE);
		const presenter = await openByKey(page);
		const presenterErrors = watchErrors(presenter);
		await expect(presenter).toHaveTitle(`발표자 보기 · ${TITLE}`);
		await expectBoth(page, presenter, 0);
		await framesShown(presenter);
		await expect(presenter.locator('.ph-presenter-place-total')).toHaveText(` / ${SLIDES.at(-1)}`);
		await expect(presenter.locator('.ph-presenter-notes-body')).toContainText('격자의 칸 하나에서 시작한다');
		await expect(presenter.locator('.ph-presenter-stop')).toHaveCount(STOPS);
		// 처음 넘기기 전에는 재지 않는다. 단추로 먼저 재기 시작할 수 있다
		expect(await clockSeconds(presenter)).toBe(0);
		await startClock(presenter);
		await expect.poll(() => clockSeconds(presenter), { timeout: 5_000 }).toBeGreaterThanOrEqual(1);
		const appearance = presenter.getByRole('combobox', { name: '발표자 창 밝기' });
		await expect(appearance).toHaveValue('light');
		await expect(presenter.locator('html')).toHaveAttribute('data-desk', 'light');
		await expect(presenter.locator('.desk-audience')).toHaveText('청중 화면 표시 중');
		await appearance.selectOption('dark');
		await expect(presenter.locator('html')).toHaveAttribute('data-desk', 'dark');
		await expect(page.locator('html')).not.toHaveAttribute('data-desk', 'dark');
		await presenter.keyboard.press('b');
		await expect(presenter.locator('.desk-audience')).toHaveText('청중 화면 검게 가림');
		await presenter.keyboard.press('b');
		await expect(presenter.locator('.desk-audience')).toHaveAttribute('data-state', 'live');
		expect([...errors, ...presenterErrors]).toEqual([]);
	});

	test('두 창에서 번갈아 넘겨도 두 창이 늘 같은 자리를 가리킨다', async ({ page }) => {
		await openStage(page);
		const presenter = await openByKey(page);
		for (let at = 0; at < 6; at += 2) {
			await presenter.keyboard.press('ArrowRight');
			await expectBoth(page, presenter, at + 1);
			await page.keyboard.press('ArrowRight');
			await expectBoth(page, presenter, at + 2);
		}
		await presenter.keyboard.press('ArrowLeft');
		await expectBoth(page, presenter, 5);
		await page.keyboard.press('ArrowLeft');
		await expectBoth(page, presenter, 4);
	});

	test('마우스로 단추를 누른 뒤의 스페이스는 그 단추를 다시 누르지 않고 다음 자리로 넘긴다', async ({ page }) => {
		await openStage(page, TOKEN, 2);
		const presenter = await openByKey(page);
		await expectBoth(page, presenter, 2);
		await presenter.getByRole('button', { name: '이전', exact: true }).click();
		await expectBoth(page, presenter, 1);
		await presenter.keyboard.press('Space');
		await expectBoth(page, presenter, 2);
		await presenter.locator('.ph-presenter-reset').click();
		await presenter.keyboard.press('Space');
		await expectBoth(page, presenter, 3);
		await presenter.locator('.desk-jump[data-at="5"]').click();
		await expectBoth(page, presenter, 5);
		await presenter.keyboard.press('Space');
		await expectBoth(page, presenter, 6);
	});

	test('모핑 도중 발표자 보기에서 다음을 누르면 두 창과 새로 연 해시가 건너뛴 뒤의 자리에 선다', async ({ page }) => {
		await openStage(page, TOKEN, 3);
		const presenter = await openByKey(page);
		await expectBoth(page, presenter, 3);
		// 진행 시계만 붙잡는다. 렌더와 두 창 메시지는 계속 흐른다.
		await page.evaluate(() => {
			const now = performance.now();
			performance.now = () => now;
		});
		await page.keyboard.press('ArrowRight');
		await expect(page.locator('.ph-morph')).toHaveCount(1);
		// 도착 그림을 겹쳐 그리기 시작하면 두 창과 해시가 가는 자리를 가리킨다
		await expect.poll(() => placeOf(page)).toBe(4);
		await presenter.keyboard.press('ArrowRight');
		await expect(page.locator('.ph-morph')).toHaveCount(0);
		await page.evaluate(() => { Reflect.deleteProperty(performance, 'now'); });
		await expectBoth(page, presenter, 5);
		await framesShown(presenter);
		await expect(page.locator('.ph-stage:not([inert]) h2')).toHaveText('한 줄짜리 규칙, 끝없는 변화');
		await page.reload();
		await expectBoth(page, presenter, 5);
		await expect(page.locator('.ph-morph')).toHaveCount(0);
	});

	test('두 창에서 거의 함께 누른 입력은 저마다 한 번씩 처리되고 두 창이 같은 자리에 선다', async ({ page }) => {
		await openStage(page);
		const presenter = await openByKey(page);
		await Promise.all([presenter.keyboard.press('ArrowRight'), page.keyboard.press('ArrowRight')]);
		await expectBoth(page, presenter, 2);
		await Promise.all([presenter.keyboard.press('ArrowRight'), page.keyboard.press('ArrowLeft')]);
		await expectBoth(page, presenter, 2);
	});

	test('같은 명령이 두 번 닿아도 한 번만 처리한다', async ({ page }) => {
		await openStage(page);
		const presenter = await openByKey(page);
		await spy(presenter, TOKEN);
		await presenter.keyboard.press('ArrowRight');
		await expectBoth(page, presenter, 1);
		// 발표자 보기가 보낸 그 명령을 같은 채널에 두 번 더 보낸다
		await presenter.evaluate(() => {
			const spyState = window.__spy;
			const command = spyState?.seen.find((m) => typeof m === 'object' && m !== null && Reflect.get(m, 't') === 'cmd');
			if (spyState === undefined || command === undefined) throw new Error('명령을 보지 못했다');
			spyState.channel.postMessage(command);
			spyState.channel.postMessage(command);
		});
		// 더 움직이지 않는지 본다: 박동 두 번 동안 자리가 그대로다
		await page.waitForTimeout(2_000);
		await expectBoth(page, presenter, 1);
	});

	test('늦게 연 발표자 보기가 지금 자리와 그때까지의 경과 시간으로 선다', async ({ page }) => {
		await openStage(page);
		for (let i = 0; i < 3; i++) {
			await page.keyboard.press('ArrowRight');
			await ready(page);
		}
		await page.waitForTimeout(3_000);
		const presenter = await openByKey(page);
		await expectBoth(page, presenter, 3);
		expect(await clockSeconds(presenter)).toBeGreaterThanOrEqual(3);
	});

	test('발표 화면을 다시 불러오면 발표자 보기가 저절로 다시 붙어 같은 자리와 이어진 시간을 보이고, 그 뒤 한 번 누른 것은 한 번 간다', async ({ page }) => {
		await openStage(page);
		const presenter = await openByKey(page);
		await presenter.keyboard.press('ArrowRight');
		await presenter.keyboard.press('ArrowRight');
		await expectBoth(page, presenter, 2);
		await expect.poll(() => clockSeconds(presenter)).toBeGreaterThanOrEqual(4);
		const shown = await clockSeconds(presenter);
		const since = Date.now();
		await page.reload();
		await ready(page);
		await linked(presenter);
		await expectBoth(page, presenter, 2);
		// 다시 불러온 때가 아니라 처음 연 때부터 센다. 0에서 다시 세면 앞에 보인 시간만큼 늘 모자란다
		await expect.poll(async () => shown + (Date.now() - since) / 1000 - (await clockSeconds(presenter))).toBeLessThan(2);
		await presenter.keyboard.press('ArrowRight');
		await expectBoth(page, presenter, 3);
		await page.waitForTimeout(1_500);
		await expectBoth(page, presenter, 3);
	});

	test('발표자 보기를 다시 불러오면 같은 자리로 다시 붙고, 그 뒤 한 번 누른 것은 한 번 간다', async ({ page }) => {
		await openStage(page);
		const presenter = await openByKey(page);
		await page.keyboard.press('ArrowRight');
		await expectBoth(page, presenter, 1);
		await presenter.reload();
		await linked(presenter);
		await expectBoth(page, presenter, 1);
		await presenter.keyboard.press('ArrowRight');
		await expectBoth(page, presenter, 2);
		await page.waitForTimeout(1_500);
		await expectBoth(page, presenter, 2);
	});

	test('같은 덱을 두 세션으로 띄우면 서로의 자리가 섞이지 않는다', async ({ page, context }) => {
		await openStage(page, TOKEN);
		const second = await context.newPage();
		await openStage(second, OTHER);
		const one = await openByUrl(context, TOKEN);
		const two = await openByUrl(context, OTHER);
		await one.keyboard.press('ArrowRight');
		await expectBoth(page, one, 1);
		await one.keyboard.press('ArrowRight');
		await expectBoth(page, one, 2);
		await two.keyboard.press('End');
		await expectBoth(second, two, STOPS - 1);
		await page.waitForTimeout(1_500);
		await expectBoth(page, one, 2);
		await expectBoth(second, two, STOPS - 1);
	});

	test('한 세션의 발표자 보기 둘이 함께 붙어 끊기지 않고, 둘의 명령을 모두 처리한다', async ({ page, context }) => {
		await openStage(page);
		const one = await openByKey(page);
		const two = await openByUrl(context, TOKEN);
		await one.keyboard.press('ArrowRight');
		await expectBoth(page, one, 1);
		await expectBoth(page, two, 1);
		await two.keyboard.press('ArrowRight');
		await expectBoth(page, one, 2);
		await expectBoth(page, two, 2);
		// 박동 여럿이 지나도 어느 쪽도 끊기지 않는다
		await page.waitForTimeout(5_000);
		await expect(view(one)).toHaveAttribute('data-link', 'linked');
		await expect(view(two)).toHaveAttribute('data-link', 'linked');
	});

	test('발표자 보기가 모두 떠나면 발표 화면이 상태 보내기를 멈춘다', async ({ page }) => {
		await openStage(page);
		const presenter = await openByKey(page);
		await spy(page, TOKEN);
		await page.waitForTimeout(2_000);
		expect(await spied(page, 'state')).toBeGreaterThan(0);
		await presenter.close();
		// 떠난다는 알림이 없었어도 조용함(3 초) 뒤에는 잊는다
		await page.waitForTimeout(4_500);
		const before = await spied(page, 'state');
		await page.waitForTimeout(3_000);
		expect(await spied(page, 'state')).toBe(before);
	});

	test('발표 탭의 주소에서 자리를 고치면 발표 화면이 그 자리로 가고 발표자 보기가 따라온다', async ({ page }) => {
		await openStage(page);
		const presenter = await openByKey(page);
		await page.evaluate((token) => {
			location.hash = `#s=${token}&at=5`;
		}, TOKEN);
		await expectBoth(page, presenter, 5);
		expect(await page.evaluate(() => location.hash)).toBe(`#s=${TOKEN}&at=5`);
	});

	test('발표 화면이 사라지면 끊겼다고 알리고 조작을 막으며, 다시 뜨면 저절로 다시 붙는다', async ({ page, context }) => {
		await openStage(page);
		const presenter = await openByUrl(context);
		await page.goto('about:blank');
		await expect(view(presenter)).toHaveAttribute('data-link', 'lost', LINK_WAIT);
		await expect(presenter.getByRole('status')).toHaveText('발표 화면과 끊겼습니다. 다시 잇는 중입니다');
		await expect(presenter.getByRole('button', { name: '다음', exact: true })).toBeDisabled();
		await page.goto(stageUrl(TOKEN, 4));
		await ready(page);
		await linked(presenter);
		await expectBoth(page, presenter, 4);
	});

	test('자리가 많아 띠가 모자라도 두 자리 번호가 한 줄에 선다', async ({ page }) => {
		// 예제 덱에는 구간 안에 있는 두 자리 번호가 없다. 받은 문서의 자리만 열두 구간에 넷씩으로 바꾼다.
		const stops = Array.from({ length: 48 }, (_, at) => ({ segment: Math.floor(at / 4), beat: at % 4, notes: null, beatNotes: null }));
		await page.route(/\/decks\/pages\/presenter(\?.*)?$/, async (route) => {
			const response = await route.fetch();
			const body = (await response.text()).replace(/(id="ph-boot">)([^<]*)/, (_, open: string, boot: string) =>
				`${open}${JSON.stringify({ ...JSON.parse(boot), stops })}`);
			await route.fulfill({ response, body });
		});
		await page.setViewportSize({ width: 920, height: 800 });
		await page.goto(presenterUrl(TOKEN, 'pages'));
		const buttons = page.locator('.ph-presenter-stop');
		await expect(buttons).toHaveCount(stops.length);
		await expect(buttons.first()).toBeVisible();
		const wrapped = await buttons.evaluateAll((all) => all.filter((stop) => {
			const range = document.createRange();
			range.selectNodeContents(stop);
			return range.getClientRects().length > 1;
		}).map((stop) => stop.textContent));
		expect(wrapped).toEqual([]);
	});

	test('긴 노트를 내려 읽다가 넘기면 다음 노트를 첫 줄부터 보이고, 같은 자리에서는 읽던 곳을 지킨다', async ({ page, context }) => {
		// 예제 덱의 노트는 한두 문장이다. 받은 문서의 노트만 칸보다 긴 글로 바꾼다
		await context.route(/\/decks\/demo\/presenter(\?.*)?$/, async (route) => {
			const response = await route.fetch();
			const body = (await response.text()).replace(/(id="ph-boot">)([^<]*)/, (_, open: string, json: string) => {
				const boot = JSON.parse(json);
				boot.stops = boot.stops.map((stop: object, at: number) => ({
					...stop,
					notes: Array.from({ length: 60 }, (_line, line) => `${at + 1}번째 자리의 ${line + 1}번째 줄`).join('\n')
				}));
				return open + JSON.stringify(boot);
			});
			await route.fulfill({ response, body });
		});
		await openStage(page);
		const presenter = await openByKey(page);
		await expectBoth(page, presenter, 0);
		const notes = presenter.locator('.ph-presenter-notes-body');
		const scrolled = () => notes.evaluate((el) => Math.round(el.scrollTop));
		await startClock(presenter);
		await notes.hover();
		await presenter.mouse.wheel(0, 300);
		await expect.poll(scrolled).toBeGreaterThan(100);
		// 발표 화면은 자리가 그대로여도 상태를 되풀이해 보낸다. 부드럽게 굴러가는 것이 멎은 뒤의 자리로 견준다
		let reading = -1;
		await expect.poll(async () => {
			const before = reading;
			reading = await scrolled();
			return reading === before;
		}).toBe(true);
		const since = await clockSeconds(presenter);
		await expect.poll(() => clockSeconds(presenter), { timeout: 5_000 }).toBeGreaterThan(since + 1);
		expect(await scrolled()).toBe(reading);
		await presenter.keyboard.press('ArrowRight');
		await expectBoth(page, presenter, 1);
		await expect(notes).toContainText('2번째 자리의 1번째 줄');
		expect(await scrolled()).toBe(0);
	});

	test('넓은 창은 지금 화면 아래에 슬라이드 목록을, 노트 아래에 다음 화면을 둔다. 창이 좁으면 아래에 노트를 쌓는다', async ({ page }) => {
		await openStage(page);
		const presenter = await openByKey(page);
		await framesShown(presenter);
		const measure = async (width: number, height: number) => {
			await presenter.setViewportSize({ width, height });
			return presenter.evaluate(async () => {
				// 바깥 칸의 ResizeObserver가 창에 맞춰 분할선의 방향과 위치를 바꾼 뒤에 잰다.
				await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
				const box = (selector: string) => {
					const found = document.querySelector(selector);
					if (found === null) throw new Error(`${selector} 가 없다`);
					const { left, top, right, bottom, width: w, height: h } = found.getBoundingClientRect();
					return { left, top, right, bottom, w, h };
				};
				const notes = document.querySelector('.ph-presenter-notes-body');
				return {
					now: box('.ph-presenter-now .ph-presenter-frame'),
					next: box('.ph-presenter-next .ph-presenter-frame'),
					nextHead: box('.ph-presenter-next .ph-presenter-head'),
					nextWhere: box('.ph-presenter-next .ph-presenter-where'),
					nowCell: box('.ph-presenter-now'),
					nextCell: box('.ph-presenter-next'),
					reel: box('.desk-reel'),
					notes: box('.ph-presenter-notes'),
					nav: box('.ph-presenter-nav'),
					font: notes === null ? 0 : Number.parseFloat(getComputedStyle(notes).fontSize)
				};
			});
		};
		// 첫 크기는 P 로 열 때의 창이다(presenter-link 의 opener.client.ts)
		const opened = await measure(1100, 760);
		const flat = await measure(1280, 640);
		const large = await measure(1728, 980);
		// 화면 절반에 붙인 창과, 처음 연 창을 175%로 확대한 크기
		const half = await measure(500, 760);
		const zoomed = await measure(628, 434);
		const phone = await measure(390, 844);
		for (const [name, at] of Object.entries({ opened, flat, large, half, zoomed, phone })) {
			// 두 화면 틀은 덱의 비율(16:9)을 지키고 제 칸을 넘지 않는다
			expect(Math.abs(at.now.w / at.now.h - 16 / 9), name).toBeLessThan(0.02);
			expect(Math.abs(at.next.w / at.next.h - 16 / 9), name).toBeLessThan(0.03);
			expect(at.now.bottom, name).toBeLessThanOrEqual(at.nowCell.bottom + 1);
			expect(at.next.bottom, name).toBeLessThanOrEqual(at.nextCell.bottom + 1);
			expect(at.next.top, name).toBeGreaterThan(at.now.bottom);
			expect(at.nextHead.left, name).toBeGreaterThan(at.next.right);
			expect(at.nextWhere.right, name).toBeLessThanOrEqual(at.nextCell.right + 1);
			if (at === opened || at === flat || at === large) {
				expect(at.reel.h, name).toBeGreaterThan(0);
				expect(at.reel.top, name).toBeGreaterThan(at.nowCell.bottom);
				expect(at.nextCell.top, name).toBeGreaterThan(at.notes.bottom);
				expect(at.notes.left, name).toBeGreaterThan(at.nowCell.right);
				expect(at.reel.left, name).toBeCloseTo(at.nowCell.left, 0);
				expect(at.reel.right, name).toBeCloseTo(at.nowCell.right, 0);
				expect(at.notes.top, name).toBeCloseTo(at.nowCell.top, 0);
				expect(at.nextCell.left, name).toBeCloseTo(at.notes.left, 0);
				expect(at.nextCell.top, name).toBeCloseTo(at.reel.top, 0);
				expect(at.nav.top, name).toBeGreaterThan(at.nextCell.bottom);
			} else if (at === half || at === phone) {
				expect(at.notes.top, name).toBeGreaterThan(at.nextCell.bottom);
				expect(at.notes.w, name).toBe(at.nowCell.w);
			} else {
				expect(Math.abs(at.notes.top - at.nowCell.top), name).toBeLessThanOrEqual(1);
				expect(Math.abs(at.notes.bottom - at.nextCell.bottom), name).toBeLessThanOrEqual(1);
				expect(at.notes.left, name).toBeGreaterThan(at.nowCell.right);
			}
			expect(at.nav.top, name).toBeGreaterThan(at.notes.bottom);
		}
		// 처음 연 창에서는 지금 화면이 폭의 3분의 2에 가깝고, 납작한 창에서는 줄어든 만큼을 노트가 받는다
		expect(opened.now.w).toBeGreaterThan(660);
		expect(opened.notes.h).toBeGreaterThanOrEqual(opened.now.h - 1);
		expect(flat.now.w).toBeLessThan(opened.now.w);
		expect(flat.notes.w).toBeGreaterThan(opened.notes.w);
		expect(opened.font).toBeGreaterThanOrEqual(22);
		expect(large.font).toBeGreaterThan(26);
	});

	test('긴 안내가 떠도 지금 화면의 머리 줄은 한 줄로 남아 화면이 줄지 않고, 전체 보기에서는 칸을 덮지 않는다', async ({ page, context }) => {
		// 발표하는 동안 덱을 저장한 것처럼 목록의 입력 판만 바꿔 준다. 안내 가운데 가장 긴 글이 뜨고, 두 창을 다시 열 때까지 남는다
		await context.route('**/decks.json', async (route) => {
			const response = await route.fetch();
			const list = await response.json();
			for (const deck of list.decks) if (deck.id === 'demo') deck.bake = { ...deck.bake, input: '0'.repeat(64) };
			await route.fulfill({ response, json: list });
		});
		await openStage(page);
		const presenter = await openByKey(page);
		const status = presenter.locator('.ph-presenter-status.ph-presenter-input');
		await expect(status).toContainText('덱이 바뀌었습니다');
		// 첫째는 P 로 열리는 크기다. 높이가 줄면 지금 화면이 좁아져 안내의 폭이 모자란다. 얼마부터 모자란지는 기기의 한글 글꼴에 달렸으므로 두 높이를 본다
		const opened = { width: 1100, height: 760 };
		const sizes = [opened, { width: 1100, height: 660 }, { width: 1100, height: 620 }, { width: 1280, height: 620 }, { width: 640, height: 720 }];
		for (const size of sizes) {
			const name = `${size.width}x${size.height}`;
			await presenter.setViewportSize(size);
			const at = await presenter.evaluate(() => {
				const box = (selector: string) => {
					const found = document.querySelector(selector);
					if (found === null) throw new Error(`${selector} 가 없다`);
					return found.getBoundingClientRect();
				};
				const note = document.querySelector('.ph-presenter-status');
				if (!note) throw new Error('판 변경 안내가 없다');
				const wide = !!document.querySelector('[data-wide][data-layout="cue"] [data-split="vertical"]');
				const card = () => box('.ph-presenter-now .ph-presenter-frame').toJSON();
				const frame = card();
				const cell = box('.ph-presenter-now');
				const bounds = note.getBoundingClientRect();
				const cut = note.scrollWidth - note.clientWidth;
				const label = wide ? null : box('.ph-presenter-now .ph-presenter-label').height;
				const where = wide ? null : box('.ph-presenter-now .ph-presenter-where').width;
				const text = note.textContent;
				note.textContent = '';
				note.classList.remove('ph-presenter-input');
				const plain = card();
				note.classList.add('ph-presenter-input');
				note.textContent = text;
				return { frame, plain, label, where, cut, notice: bounds.toJSON(), cell: cell.toJSON(), bar: box('.ph-presenter-bar').bottom };
			});
			expect(at.frame, name).toEqual(at.plain);
			if (at.label !== null) expect(at.label, name).toBeLessThan(24);
			expect(at.notice.height, name).toBeLessThan(24);
			expect(at.notice.top, name).toBeGreaterThanOrEqual(at.bar);
			expect(at.notice.bottom, name).toBeLessThanOrEqual(at.frame.top);
			expect(at.notice.left, name).toBeGreaterThanOrEqual(at.cell.left);
			expect(at.notice.right, name).toBeLessThanOrEqual(at.cell.right + 1);
			// 넓은 창은 머리 띠 아래 한 줄을 쓰고, 좁은 창에서는 자리 글이 먼저 폭을 내준다.
			if (at.where === null || at.where > 0 || size === opened) expect(at.cut, name).toBe(0);
		}
		await overviewButton(presenter).click();
		await expect(tiles(presenter)).toHaveCount(STOPS);
		// 500px 에서는 이름 옆에 안내가 다 들어가지 않는다
		for (const size of [...sizes, { width: 500, height: 760 }]) {
			const name = `${size.width}x${size.height} 전체 보기`;
			await presenter.setViewportSize(size);
			const [note, tile] = await Promise.all([status.boundingBox(), tiles(presenter).nth(0).boundingBox()]);
			expect(note, name).not.toBeNull();
			expect((note?.y ?? 0) + (note?.height ?? 0), name).toBeLessThanOrEqual(tile?.y ?? 0);
			expect((note?.x ?? 0) + (note?.width ?? 0), name).toBeLessThanOrEqual(size.width);
		}
	});

	test('키보드만으로 발표자 보기를 걷는다: 단추마다 초점이 보이고, 자리 단추를 Enter 로 누르면 그 자리로 간다', async ({ page, browserName }) => {
		// Safari(WebKit)는 Tab 이 단추를 건너뛰지 않게 Option+Tab 을 누른다
		const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
		await openStage(page);
		const presenter = await openByKey(page);
		await presenter.setViewportSize({ width: 920, height: 760 });
		await expect(presenter.locator('.ph-presenter-strip')).toBeVisible();
		// P 를 누른 발표 화면의 창에서 발표자 보기의 창으로 옮겨 간다(창 사이를 옮기는 것은 이 문서의 키가 아니다)
		await presenter.bringToFront();
		await presenter.evaluate(() => window.focus());
		// 첫 자리에서는 이전 단추가 꺼져 있어 Tab 이 건너뛴다. 방향키로 둘째 자리로 옮겨 단추를 모두 켠다
		await presenter.keyboard.press('ArrowRight');
		await expectBoth(page, presenter, 1);
		const names: string[] = [];
		const controls = ['화면 배치', '목표 시간(분)', '다시 재기', '발표자 창 밝기', '연습', '확대', '레이저 포인터', '펜', '슬라이드와 노트 크기 조절', '가− 노트 글자 작게', '가+ 노트 글자 크게'];
		if (await presenter.getByRole('button', { name: '노트 편집' }).isVisible()) controls.push('노트 편집');
		if (await presenter.locator('#nr-open').isVisible()) controls.push('에이전트 요청');
		controls.push('이전', '다음', '전체 보기', '화면 가리기', '청중 화면 전체화면', '표시', '개인 메모', '기록 0개', '단축키');
		for (let i = 0; i < controls.length + STOPS; i++) {
			await presenter.keyboard.press(tab);
			const focused = await presenter.evaluate(() => {
				const el = document.activeElement;
				if (!(el instanceof HTMLElement)) return null;
				const ring = el.closest('.desk-pref') ?? el;
				return { name: el.getAttribute('aria-label') ?? el.textContent ?? '', visible: el.matches(':focus-visible'), outline: getComputedStyle(ring).outlineStyle };
			});
			expect(focused, `${i + 1}번째 Tab`).not.toBeNull();
			expect(focused?.visible, `${focused?.name} 의 초점이 보인다`).toBe(true);
			expect(focused?.outline, `${focused?.name} 의 초점 테두리`).not.toBe('none');
			names.push(focused?.name ?? '');
		}
		expect(names.slice(0, controls.length)).toEqual(controls);
		expect(names.slice(controls.length).map((n) => /^슬라이드 (\d+)/.exec(n)?.[1])).toEqual(SLIDES.map(String));
		// 마지막 자리 단추에 초점이 있다. 여섯째 자리 단추로 돌아가 Enter 로 누른다
		await presenter.locator('.ph-presenter-stop[data-at="5"]').focus();
		await presenter.keyboard.press('Enter');
		await expectBoth(page, presenter, 5);
		await presenter.keyboard.press('Home');
		await expectBoth(page, presenter, 0);
		await presenter.keyboard.press('End');
		await expectBoth(page, presenter, STOPS - 1);
	});

	test('전체 보기에서 고른 자리로 두 창이 함께 가고, 여닫아도 두 미리보기 문서는 다시 싣지 않는다', async ({ page }) => {
		const errors = watchErrors(page);
		await openStage(page);
		const presenter = await openByKey(page);
		const presenterErrors = watchErrors(presenter);
		await framesShown(presenter);
		let loads = 0;
		presenter.on('framenavigated', () => { loads += 1; });
		const toggle = overviewButton(presenter);
		await toggle.click();
		await expect(toggle).toHaveAttribute('aria-expanded', 'true');
		await expect(tiles(presenter)).toHaveCount(STOPS);
		await expect(presenter.locator('.ph-presenter-now .ph-presenter-fit')).toBeHidden();
		await expect(tiles(presenter).nth(0)).toBeFocused();
		await expect(tiles(presenter).nth(0)).toHaveAttribute('aria-current', 'step');
		await expect(tiles(presenter).nth(5).locator('img')).toBeVisible({ timeout: 45_000 });
		// 여는 동안 발표 화면은 움직이지 않는다
		await expectBoth(page, presenter, 0);
		await tiles(presenter).nth(5).click();
		await expectBoth(page, presenter, 5);
		await expect(presenter.locator('.ph-overview')).toBeHidden();
		await expect(toggle).toHaveAttribute('aria-expanded', 'false');
		await framesShown(presenter);
		expect(loads).toBe(0);
		// 고른 뒤의 스페이스는 전체 보기를 다시 열지 않고 다음 자리로 간다
		await expect(presenter.getByRole('button', { name: '다음', exact: true })).toBeFocused();
		await presenter.keyboard.press('Space');
		await expectBoth(page, presenter, 6);
		await expect(presenter.locator('.ph-overview')).toBeHidden();
		// 마우스로 열었다가 고르지 않고 닫은 뒤에도 같다
		await toggle.click();
		await expect(tiles(presenter).nth(6)).toBeFocused();
		await presenter.keyboard.press('Escape');
		await presenter.keyboard.press('Space');
		await expectBoth(page, presenter, 7);
		await expect(presenter.locator('.ph-overview')).toBeHidden();
		expect([...errors, ...presenterErrors]).toEqual([]);
	});

	test('키보드만으로 전체 보기를 열고 고르고 닫는다. 방향키는 칸을 옮기고 PageDown 은 그대로 덱을 넘긴다', async ({ page, browserName }) => {
		const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
		await openStage(page);
		const presenter = await openByKey(page);
		await presenter.bringToFront();
		await presenter.keyboard.press('o');
		const list = tiles(presenter);
		await expect(list.nth(0)).toBeFocused();
		await presenter.keyboard.press('ArrowRight');
		await expect(list.nth(1)).toBeFocused();
		// 한 줄에 놓인 칸 수는 창의 너비가 정한다. 바로 아래 칸은 왼쪽이 같고 더 낮다
		await presenter.keyboard.press('ArrowDown');
		const [above, below] = await Promise.all([list.nth(1).boundingBox(), presenter.locator('.ph-overview-tile:focus').boundingBox()]);
		if (above === null || below === null) throw new Error('칸이 보이지 않는다');
		expect(below.x).toBeCloseTo(above.x, 0);
		expect(below.y).toBeGreaterThan(above.y);
		await presenter.keyboard.press('ArrowUp');
		await presenter.keyboard.press('End');
		await expect(list.nth(STOPS - 1)).toBeFocused();
		await expectBoth(page, presenter, 0);
		// 칸은 탭으로 한 번만 지난다. 아래 줄의 첫 단추에서 전체 보기를 닫을 수 있다.
		await presenter.keyboard.press(tab);
		await expect(overviewButton(presenter)).toBeFocused();
		await presenter.keyboard.press('Home');
		await expect(list.nth(0)).toBeFocused();
		await presenter.keyboard.press('PageDown');
		await expectBoth(page, presenter, 1);
		await expect(list.nth(1)).toHaveAttribute('aria-current', 'step');
		await expect(list.nth(0)).toBeFocused();
		for (let i = 0; i < 3; i++) await presenter.keyboard.press('ArrowRight');
		await presenter.keyboard.press('Enter');
		await expectBoth(page, presenter, 3);
		await expect(presenter.locator('.ph-overview')).toBeHidden();
		await presenter.locator('.desk-jump[data-at="6"]').focus();
		await presenter.keyboard.press('o');
		await expect(list.nth(3)).toBeFocused();
		await presenter.keyboard.press('Escape');
		await expect(presenter.locator('.desk-jump[data-at="6"]')).toBeFocused();
		await expectBoth(page, presenter, 3);
		// 마지막 자리에서는 「다음」이 꺼져 있다. 앞자리를 고르면 켜지는 대로 초점이 간다
		await presenter.keyboard.press('End');
		await expectBoth(page, presenter, STOPS - 1);
		await presenter.keyboard.press('o');
		await presenter.keyboard.press('Home');
		await presenter.keyboard.press('Enter');
		await expectBoth(page, presenter, 0);
		await expect(presenter.getByRole('button', { name: '다음', exact: true })).toBeFocused();
		await presenter.keyboard.press('Enter');
		await expectBoth(page, presenter, 1);
	});

	test('그림을 받지 못한 칸은 번호와 노트로 보이고 그대로 고를 수 있으며, 다시 열면 그림을 다시 청한다', async ({ page, context }) => {
		let fail = true;
		await context.route('**/thumbnails/*', (route) => (fail ? route.fulfill({ status: 503, body: '' }) : route.continue()));
		await openStage(page);
		const presenter = await openByKey(page);
		const failed = presenter.waitForResponse((response) => response.url().includes('/thumbnails/8?'));
		await presenter.keyboard.press('o');
		await failed;
		const tile = tiles(presenter).nth(4);
		await expect(tile.locator('.ph-overview-large')).toBeVisible();
		await expect(tile.locator('.ph-overview-note')).toBeVisible();
		await expect(presenter.locator('.ph-overview img')).toHaveCount(0);
		await expect(presenter.getByRole('status')).toBeEmpty();
		await tile.click();
		await expectBoth(page, presenter, 4);
		fail = false;
		await presenter.keyboard.press('o');
		await expect(tile.locator('img')).toBeVisible({ timeout: 45_000 });
		await expect(tile.locator('.ph-overview-large')).toBeHidden();
	});

	test('전체 보기를 연 채 발표 화면이 사라지면 끊겼다고 알리고 고르지 못하게 하며, 다시 붙으면 되살린다', async ({ page, context }) => {
		await openStage(page);
		const presenter = await openByUrl(context);
		await presenter.keyboard.press('o');
		await page.goto('about:blank');
		await expect(view(presenter)).toHaveAttribute('data-link', 'lost', LINK_WAIT);
		await expect(presenter.getByRole('status')).toBeVisible();
		await expect(presenter.getByRole('status')).toHaveText('발표 화면과 끊겼습니다. 다시 잇는 중입니다');
		await expect(tiles(presenter).nth(2)).toHaveAttribute('aria-disabled', 'true');
		await presenter.keyboard.press('ArrowRight');
		await presenter.keyboard.press('Enter');
		await expect(presenter.locator('.ph-overview')).toBeVisible();
		await page.goto(stageUrl(TOKEN, 4));
		await ready(page);
		await linked(presenter);
		await expect(tiles(presenter).nth(4)).toHaveAttribute('aria-current', 'step');
		await presenter.keyboard.press('Enter');
		await expectBoth(page, presenter, 1);
	});

	test('axe 로 본 발표자 보기에 serious·critical 위반이 없다', async ({ page }) => {
		await openStage(page);
		const presenter = await openByKey(page);
		await framesShown(presenter);
		for (const at of [0, STOPS - 1]) {
			if (at > 0) {
				await presenter.keyboard.press('End');
				await expectBoth(page, presenter, at);
				await framesShown(presenter, true);
			}
			const serious = (await axe(presenter))
				.filter((v) => v.impact === 'serious' || v.impact === 'critical')
				.flatMap((v) => v.nodes.map((node) => `${v.id} (${v.impact}): ${node.target.map(String).join(' ')}`));
			expect.soft(serious, `자리 ${at + 1}`).toEqual([]);
		}
	});

	test('axe 로 본 전체 보기에 serious·critical 위반이 없다. 그림이 없을 때와 있을 때를 모두 본다', async ({ page, context }) => {
		const release = Promise.withResolvers<void>();
		await context.route('**/thumbnails/*', async (route) => {
			await release.promise;
			await route.continue().catch(() => undefined);
		});
		await openStage(page, TOKEN, 1);
		const presenter = await openByKey(page);
		await presenter.keyboard.press('o');
		const check = async (when: string): Promise<void> => {
			const serious = (await axe(presenter))
				.filter((v) => v.impact === 'serious' || v.impact === 'critical')
				.flatMap((v) => v.nodes.map((node) => `${v.id} (${v.impact}): ${node.target.map(String).join(' ')}`));
			expect.soft(serious, when).toEqual([]);
		};
		await check('그림 없음');
		release.resolve();
		await expect(presenter.locator('.ph-overview img')).toHaveCount(STOPS, { timeout: 60_000 });
		await check('그림 있음');
	});

	for (const size of [
		{ width: 1440, height: 900 },
		{ width: 1280, height: 800 }
	]) {
		test(`${size.width}×${size.height} 의 발표자 보기가 기준 이미지와 같다`, async ({ page }, info: TestInfo) => {
			await openStage(page);
			const presenter = await openByKey(page);
			await presenter.setViewportSize(size);
			// 제목 낱장(다섯째 자리)과 두 단 낱장은 시각이 흐르지 않는 화면이다
			await presenter.locator('.desk-jump[data-at="4"]').click();
			await expectBoth(page, presenter, 4);
			await framesShown(presenter);
			await presenter.evaluate(() => document.fonts.ready.then(() => undefined));
			// 초점과 마우스가 남긴 모습을 지운다
			await presenter.evaluate(() => {
				if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
			});
			await presenter.mouse.move(0, 0);
			if (BASELINE_PLATFORM[info.project.name] !== process.platform) return;
			// 이 덱의 네 장은 모두 보이므로 도착 화면의 그림이 다 뜬 뒤에 비교한다.
			await expect(presenter.locator('.desk-thumb img')).toHaveCount(new Set(SLIDES).size, { timeout: 60_000 });
			// 흐르는 경과 시간과 현재 시각은 숨긴다. mask 는 맨 위 층의 popover 로 덮는데, 플레이어 문서의 ::backdrop 규칙이 그 뒤를 무대 바깥 색으로
			// 칠해 화면 전체가 지워진다. 시계는 글자만 바꾸고 숫자의 폭이 같아 숨겨도 배치는 그대로다
			await hideClocks(presenter);
			await expect(presenter).toHaveScreenshot(`presenter-${size.width}x${size.height}.png`, {
				animations: 'disabled',
				maxDiffPixelRatio: 0.001
			});
		});
	}

	test('1440×900 의 전체 보기가 기준 이미지와 같다', async ({ page, context }, info: TestInfo) => {
		// 그림은 썸네일 시험이 본다. 여기서는 번호와 글, 지금 자리와 초점의 배치만 본다
		await context.route('**/thumbnails/*', (route) => route.fulfill({ status: 503, body: '' }));
		await openStage(page, TOKEN, 1);
		const presenter = await openByKey(page);
		await presenter.keyboard.press('o');
		await presenter.keyboard.press('ArrowRight');
		await expect(tiles(presenter).nth(2)).toBeFocused();
		await presenter.evaluate(() => document.fonts.ready.then(() => undefined));
		await presenter.mouse.move(0, 0);
		if (BASELINE_PLATFORM[info.project.name] !== process.platform) return;
		await hideClocks(presenter);
		await expect(presenter).toHaveScreenshot('presenter-overview-1440x900.png', { animations: 'disabled', maxDiffPixelRatio: 0.001 });
	});
});

test('노트만 저장해도 재접속 인사에서 알리고 두 창을 다시 열 때 새 노트와 카드를 그린다', async ({ page, context }) => {
	const streams: Route[] = [];
	const readers: string[] = [];
	const firstInput = '1'.repeat(64);
	let input = firstInput;
	let revision = '1';
	let changedCard = false;
	const original = '규칙은 전체를 모른다';
	const revised = '한 칸은 이웃만 본다';
	const note = '이웃 칸을 가리킨다.';
	let originalFrame = '';
	await context.route(/\/decks\/demo\/(presenter|present|card)(\?.*)?$/, async (route) => {
		// 알림 시험에서 바꾼 판을 서버에 청하지 않고 원래 발표자 응답의 카드에 같은 변경을 입힌다.
		const url = new URL(route.request().url());
		const response = await route.fetch(url.pathname.endsWith('/card') ? { url: new URL(originalFrame, url).href } : {});
		let body = (await response.text()).replace(/"frame":"([^"]+)"/, (_, frame: string) => {
			originalFrame = frame;
			return `"frame":"/decks/demo/card?input=${encodeURIComponent(input)}"`;
		});
		// 각 문서에 실린 판을 함께 바꾼다. 열려 있는 문서의 부트 값은 그대로다.
		body = body.replace(/"input":"[0-9a-f]{64}"/, `"input":"${input}"`);
		if (input !== firstInput) body = body.replaceAll('칸은 이웃만 본다.', note);
		if (changedCard) body = body.replaceAll(original, revised);
		await route.fulfill({ response, body });
	});
	await context.route('**/events', (route) => {
		readers.push(route.request().frame().url());
		streams.push(route);
	});
	await context.route('**/decks.json', (route) => {
		const json: DeckListJson = {
			generation: 'one', revision, unreadable: [],
			decks: ['pages', 'demo'].map((id) => ({
				id, title: id, canvas: { w: 1280, h: 720 }, theme: 'default', warnings: [], segmentCount: 4,
				bake: { input: id === 'demo' ? input : revision, state: revision === '1' ? 'checking' : 'ready', different: [] }
			}))
		};
		return route.fulfill({ json });
	});

	/** 응답 하나에 현재 판을 알리고 연결을 닫는다. 다음 인사는 브라우저가 스스로 다시 붙어야 받는다. */
	const greet = async (presenter: Page, next: string): Promise<void> => {
		await expect.poll(() => streams.length).toBe(1);
		const stream = streams.shift();
		if (!stream) throw new Error('덱 알림 연결이 없다');
		revision = next;
		const received = presenter.waitForResponse('**/decks.json');
		await stream.fulfill({
			contentType: 'text/event-stream',
			body: `retry: 100\nevent: decks\ndata: ${JSON.stringify({ revision })}\n\n`
		});
		await (await received).finished();
	};
	await openStage(page, TOKEN, 4);
	const presenter = await openByUrl(context);
	await framesShown(presenter);
	const status = presenter.getByRole('status');
	const notes = presenter.locator('.ph-presenter-notes-body');
	const card = presenter.locator('.ph-presenter-now .ph-presenter-frame');
	const bar = presenter.locator('.ph-presenter-bar');
	const notesPanel = presenter.locator('.ph-presenter-notes');
	const originalCard = await card.boundingBox();
	const heading = '.ph-stage:not([inert]) h1';
	await greet(presenter, '1');
	await greet(presenter, '2'); // 다른 덱의 입력과 이 덱의 판정만 바뀌었다.
	await expect(status).toBeEmpty();
	await startClock(presenter);
	await expect.poll(() => clockSeconds(presenter)).toBeGreaterThan(0);
	const elapsed = await clockSeconds(presenter);
	input = '2'.repeat(64);
	await greet(presenter, '3');
	await expect(status).toContainText('발표 화면과 이 창을 다시 열면');
	await expect(notes).toContainText('칸은 이웃만 본다.');
	expect(await clockSeconds(presenter)).toBeGreaterThanOrEqual(elapsed);
	const notice = await status.boundingBox();
	const top = await bar.boundingBox();
	const side = await notesPanel.boundingBox();
	if (!notice || !top || !side || !originalCard) throw new Error('안내와 머리 띠, 노트, 카드가 모두 보여야 한다');
	expect(notice.x + notice.width).toBeLessThanOrEqual(side.x);
	expect(notice.y).toBeGreaterThanOrEqual(top.y + top.height);
	expect(notice.y + notice.height).toBeLessThanOrEqual(originalCard.y);
	expect(await card.boundingBox()).toEqual(originalCard);
	input = '3'.repeat(64);
	changedCard = true;
	await greet(presenter, '4');
	await expect(page.locator(heading)).toHaveText(original);
	await expect(presenter.frameLocator('.ph-presenter-now iframe').locator(heading)).toHaveText(original);
	await presenter.keyboard.press('ArrowRight');
	await expectBoth(page, presenter, 5);
	await expect(status).toContainText('다시 열면');
	await presenter.close();
	streams.length = 0;
	await openStage(page, TOKEN, 4);
	const reopened = await openByUrl(context);
	await greet(reopened, '4');
	await framesShown(reopened);
	await expect(reopened.getByRole('status')).toBeEmpty();
	await expect(reopened.locator('.ph-presenter-notes-body')).toContainText(note);
	await expect(page.locator(heading)).toHaveText(revised);
	await expect(reopened.frameLocator('.ph-presenter-now iframe').locator(heading)).toHaveText(revised);
	expect(readers.every((address) => new URL(address).pathname === '/decks/demo/presenter')).toBe(true);
});

test('지금·다음 카드 문서가 실패해도 발표자 보기의 단추가 초점을 지킨다', async ({ page, context }) => {
	await openStage(page);
	const release = Promise.withResolvers<void>();
	await context.route(/\/decks\/demo\/card(\?.*)?$/, async (route) => {
		await release.promise;
		const response = await route.fetch();
		const fault = { mode: 'capture', errors: [{ rule: 'deck-shape', path: '', message: '덱을 열 수 없습니다.' }] };
		const body = (await response.text()).replace(/(id="ph-boot">).*?(<\/script>)/s, '$1' + JSON.stringify(fault) + '$2');
		await route.fulfill({ response, body });
	});
	try {
		const presenter = await openByKey(page);
		const next = presenter.getByRole('button', { name: '다음', exact: true });
		await next.focus();
		release.resolve();
		await expect(presenter.locator('.ph-presenter-frame[data-state="failed"]')).toHaveCount(2);
		await expect(presenter.frameLocator('.ph-presenter-now iframe').locator('.ph-error')).toHaveCount(1);
		await expect(next).toBeFocused();
		await presenter.keyboard.press('Enter');
		await expectBoth(page, presenter, 1);
	} finally {
		release.resolve();
	}
});
