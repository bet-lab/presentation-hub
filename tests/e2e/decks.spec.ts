import { readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Frame, type FrameLocator, type Locator, type Page, type Request } from '@playwright/test';
import { copyExampleContent } from '../helpers/build.ts';
import { putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';

// 덱 목록 화면(/decks/). 덱이 하나인 목록은 공유 서버(예제 내용)로 본다. 덱이 여럿인 목록, 읽지 못한 덱, 덱이 없는 목록, 새 세대는
// 예제 내용을 리포 밖에 복사해 고친 사본에 허브를 따로 띄워 본다. 예제 내용 자체는 고치지 않는다.

const WIDE = { width: 1440, height: 900 };
const NARROW = { width: 390, height: 844 };
const WAIT = 45_000;
const DEMO_TITLE = '작은 규칙이 만드는 무늬';
const GUIDE = 'https://github.com/bet-lab/presentation-hub/blob/main/skills/authoring-decks/SKILL.md';

const card = (page: Page, id: string): Locator => page.locator(`[data-testid="deck-card"][data-deck-id="${id}"]`);
const row = (page: Page, id: string): Locator => page.locator(`[data-testid="deck-row"][data-deck-id="${id}"]`);
const filter = (page: Page): Locator => page.getByRole('searchbox', { name: '덱 거르기' });
const formGroup = (page: Page): Locator => page.getByRole('group', { name: '목록의 꼴' });
const formItem = (page: Page, name: '카드로 보기' | '표로 보기'): Locator => formGroup(page).getByRole('radio', { name });
const toast = (page: Page): Locator => page.locator('[data-sonner-toast]');
const picture = (page: Page, id: string): Locator => page.locator(`[data-deck-picture="${id}"]`);
/** 그 카드의 그림 자리 상태(drawing, drawn, unseated, failed, no-segments)를 적은 요소 */
const pictureState = (page: Page, id: string): Locator => picture(page, id).locator('[data-picture]');
/** 그 카드의 플레이어 문서 */
const playerOf = (page: Page, id: string): FrameLocator => picture(page, id).locator('iframe').contentFrame();
/**
 * demo 의 발표 주소다. 경로만 견준다. 발표 문서는 뜨자마자 제 자리를 해시(#s=…&at=0)에 적는데, 카드의 플레이어가 같은 플레이어 파일을
 * 먼저 받아 두면 새 창이 빨리 떠서 해시가 시험이 주소를 보기 전에 붙는다
 */
const isDemoPresent = (url: URL): boolean => url.pathname === '/decks/demo/present';

/**
 * 플레이어가 붙은 카드의 id(문서 차례)와, 그 가운데 그림 자리가 화면에 조금도 보이지 않는 카드의 id. 위에 붙은 머리줄과 조작부 줄에
 * 가린 부분은 보이지 않는 것으로 친다
 */
const seatsOnScreen = (page: Page): Promise<{ seated: string[]; offscreen: string[] }> =>
	page.evaluate(() => {
		const top = document.querySelector('[data-testid="deck-toolbar"]')?.getBoundingClientRect().bottom ?? 0;
		const pictures = [...document.querySelectorAll('[data-deck-picture] iframe')].map((frame) => frame.closest('[data-deck-picture]'));
		const idOf = (el: Element | null): string => el?.getAttribute('data-deck-picture') ?? '';
		return {
			seated: pictures.map(idOf),
			offscreen: pictures
				.filter((el) => {
					const r = el?.getBoundingClientRect();
					return r === undefined || r.bottom < top || r.top > window.innerHeight;
				})
				.map(idOf)
		};
	});

/** 지금 보이는(입력을 받는) 무대 틀의 제목과 패닝 보드의 칸. 덱 목록의 카드가 띄운 플레이어 문서에서 읽는다 */
const stageSeen = (frame: Frame): Promise<{ shown: number; heading: string; pan: number | null }> =>
	frame.evaluate(() => {
		const shown = [...document.querySelectorAll<HTMLElement>('.ph-stage')].filter((s) => !s.hasAttribute('inert'));
		const section = shown[0]?.querySelector('section');
		const pan = section instanceof HTMLElement ? section.style.getPropertyValue('--scene-pan') : '';
		return { shown: shown.length, heading: shown[0]?.querySelector('h1, h2')?.textContent ?? '', pan: pan === '' ? null : Number(pan) };
	});

/**
 * 그 카드의 플레이어 문서가 쓰는 세대 id(<base href="/g/<세대>/">). iframe 이 없거나 문서에 세대가 없으면 그렇다고 적은 글을 돌려준다.
 * 문서가 바뀌는 중이면 문서를 읽다가 던지고, expect.poll 이 그 오류를 실패 글에 남기고 다시 묻는다
 */
async function playerGeneration(page: Page, id: string): Promise<string> {
	const [frame] = await picture(page, id).locator('iframe').elementHandles();
	if (frame === undefined) return '(iframe 없음)';
	const doc = await frame.contentFrame();
	if (doc === null) return '(iframe 에 문서 없음)';
	const href = await doc.evaluate(() => document.querySelector('base')?.getAttribute('href') ?? null);
	return /^\/g\/([0-9a-f]+)\/$/.exec(href ?? '')?.[1] ?? `(세대가 없는 문서: base ${String(href)})`;
}

/** 덱 목록을 열고 첫 목록이 그려질 때까지 기다린다. 목록은 브라우저가 받으므로 그려졌으면 하이드레이션도 끝났다 */
async function openDecks(page: Page, path: string, first: string): Promise<void> {
	await page.goto(path);
	await expect(page.locator(`[data-deck-id="${first}"]`).first()).toBeVisible({ timeout: WAIT });
}

/** 문서가 가로로 넘치지 않는다 */
async function expectNoHorizontalOverflow(page: Page): Promise<void> {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(0);
}

// ---------- 시험이 고친 내용 사본 ----------

type Site = { hub: Hub; root: string; close(): Promise<void> };

/** 구간이 없는 덱 파일의 글 */
const emptyDeck = (id: string, title: string): string =>
	`${JSON.stringify({ v: 1, id, title, canvas: { w: 1280, h: 720 }, theme: 'default', segments: [] }, null, 2)}\n`;

/** 없는 장면을 쓰는 구간 하나가 있는 덱. 읽히지만 경고가 하나 붙는다 */
const warnedDeck = (id: string, title: string): string =>
	`${JSON.stringify(
		{
			v: 1,
			id,
			title,
			canvas: { w: 1280, h: 800 },
			theme: 'default',
			segments: [{ id: 'gone', scene: 'no-such-scene', sceneVersion: 1, seed: 0, props: {}, beats: [] }]
		},
		null,
		2
	)}\n`;

/** 예제 내용의 demo 덱을 id 와 제목만 바꿔 더한다 */
async function copyDemo(root: string, id: string, title: string): Promise<void> {
	const demo: unknown = JSON.parse(await readFile(join(root, 'decks', 'demo', 'deck.json'), 'utf8'));
	await putDeck(root, id, `${JSON.stringify(Object.assign({}, demo, { id, title }), null, 2)}\n`);
}

/** 예제 내용을 복사해 prepare 로 고친 뒤 허브를 띄운다. env 는 허브에 더 줄 환경 변수다 */
async function openSite(prepare: (root: string) => Promise<void>, env: Record<string, string> = {}): Promise<Site> {
	const content = await copyExampleContent();
	let hub: Hub;
	try {
		await prepare(content.root);
		hub = await startHub({ content: content.root, env });
	} catch (error) {
		await content.cleanup();
		throw error;
	}
	return {
		hub,
		root: content.root,
		close: async () => {
			await hub.close();
			await content.cleanup();
		}
	};
}

// ---------- 덱 하나(공유 서버) ----------

test('덱을 고르면 발표 화면이 새 창으로 열린다', async ({ page, context }) => {
	await openDecks(page, '/decks', 'demo');
	const demo = card(page, 'demo');
	// 키보드와 읽기 프로그램에는 제목 링크 하나만 보인다. 링크 글 옆에 아이콘이 없다
	const links = demo.getByRole('link');
	await expect(links).toHaveCount(1);
	const title = links.first();
	await expect(title).toHaveText(DEMO_TITLE);
	await expect(title.locator('svg')).toHaveCount(0);
	await expect(title).toHaveAttribute('target', '_blank');
	await expect(title).toHaveAttribute('rel', 'external noopener');
	await expect(title).toHaveAttribute('href', '/decks/demo/present');

	const opened = context.waitForEvent('page');
	await title.click();
	const presenter = await opened;
	await presenter.waitForURL(isDemoPresent);
	await presenter.close();
	// 허브의 창은 그 자리에 남는다
	await expect(page).toHaveURL(/\/decks$/);

	// 그림 자리 전체를 눌러도 발표 화면이 열린다
	const picture = page.locator('[data-deck-picture="demo"]');
	await expect(picture).toHaveCount(1);
	const again = context.waitForEvent('page');
	await picture.click({ position: { x: 20, y: 20 } });
	const second = await again;
	await second.waitForURL(isDemoPresent);
	await second.close();

	// 표에서도 제목이 발표 링크다
	await formItem(page, '표로 보기').click();
	const tableTitle = row(page, 'demo').getByRole('link', { name: DEMO_TITLE });
	await expect(tableTitle).toHaveAttribute('target', '_blank');
	await expect(tableTitle).toHaveAttribute('rel', 'external noopener');
	const fromTable = context.waitForEvent('page');
	await tableTitle.click();
	const third = await fromTable;
	await third.waitForURL(isDemoPresent);
	await third.close();
});

test('목록 요청을 page.route 로 붙잡아 둔 동안 뼈대가 보이고, 풀면 목록으로 바뀐다', async ({ page }) => {
	for (const [path, form] of [
		['/decks', 'grid'],
		['/decks?view=table', 'table']
	] as const) {
		let release = (): void => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		await page.route('**/decks.json', async (route) => {
			await held;
			await route.continue();
		});
		await page.goto(path);
		const skeleton = page.getByTestId('deck-skeleton');
		await expect(skeleton).toBeVisible();
		await expect(skeleton).toHaveAttribute('data-form', form);
		await expect(page.getByTestId('deck-toolbar')).toBeVisible();
		await expect(page.locator('[data-deck-id="demo"]')).toHaveCount(0);
		// 뼈대의 첫 칸(표에서는 첫 줄)은 목록이 온 뒤의 경고 없는 첫 칸과 높이가 같아 배치가 밀리지 않는다
		const place = form === 'grid' ? skeleton.locator('li').first() : skeleton.locator('tbody tr').first();
		const placeHeight = await place.evaluate((el) => el.getBoundingClientRect().height);

		release();
		const first = page.locator('[data-deck-id="demo"]').first();
		await expect(first).toBeVisible();
		await expect(skeleton).toHaveCount(0);
		const firstHeight = await first.evaluate((el) => el.getBoundingClientRect().height);
		expect(Math.abs(firstHeight - placeHeight), `${form} 의 뼈대 칸 ${placeHeight}px, 목록의 칸 ${firstHeight}px`).toBeLessThanOrEqual(1);
		await page.unrouteAll({ behavior: 'wait' });
	}
});

test('카드 격자가 기본이고, 표로 바꾼 보기가 주소에 남아 다시 읽어도 같다', async ({ page }) => {
	await openDecks(page, '/decks', 'demo');
	await expect(card(page, 'demo')).toBeVisible();
	await expect(page.getByRole('table')).toHaveCount(0);
	await expect(formItem(page, '카드로 보기')).toHaveAttribute('aria-checked', 'true');
	await expect(formItem(page, '표로 보기')).toHaveAttribute('aria-checked', 'false');

	await formItem(page, '표로 보기').click();
	await expect(page).toHaveURL(/\/decks\?view=table$/);
	await expect(row(page, 'demo')).toBeVisible();
	await expect(card(page, 'demo')).toHaveCount(0);
	// 구간 수가 표의 열에 보인다
	await expect(row(page, 'demo').getByRole('cell').nth(4)).toHaveText('4');

	await page.reload();
	await expect(page).toHaveURL(/\/decks\?view=table$/);
	await expect(row(page, 'demo')).toBeVisible();
	await expect(formItem(page, '표로 보기')).toHaveAttribute('aria-checked', 'true');

	// 고른 칸을 다시 눌러도 풀리지 않는다
	await formItem(page, '표로 보기').click();
	await expect(formItem(page, '표로 보기')).toHaveAttribute('aria-checked', 'true');
	await expect(page).toHaveURL(/\/decks\?view=table$/);
	await expect(row(page, 'demo')).toBeVisible();

	// 방향키로 칸 사이를 옮기고 고른다. 카드 격자로 돌아가면 주소에서 view 를 지운다
	await formItem(page, '표로 보기').focus();
	await page.keyboard.press('ArrowLeft');
	await expect(formItem(page, '카드로 보기')).toBeFocused();
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL(/\/decks$/);
	await expect(card(page, 'demo')).toBeVisible();
	await expect(formItem(page, '카드로 보기')).toHaveAttribute('aria-checked', 'true');

	// 모르는 꼴은 카드 격자다
	await openDecks(page, '/decks?view=list', 'demo');
	await expect(card(page, 'demo')).toBeVisible();
	await expect(card(page, 'demo')).toContainText('구간 4개');
});

test('목록을 받지 못하면 실패 알림과 다시 하기가 보이고, 다시 받으면 목록이 보인다', async ({ page }) => {
	let asked = 0;
	let failing = true;
	await page.route('**/decks.json', async (route) => {
		asked += 1;
		if (failing) await route.fulfill({ status: 500, body: 'no' });
		else await route.continue();
	});
	await page.goto('/decks');
	const failure = page.getByTestId('deck-list-failure');
	await expect(failure).toBeVisible();
	await expect(failure).toContainText('덱 목록을 읽지 못했습니다.');
	await expect(toast(page)).toHaveCount(1);
	await expect(toast(page)).toContainText('덱 목록을 읽지 못했습니다.');
	expect(asked).toBe(1);

	// 목록 자리의 다시 하기. 또 실패하면 알림은 하나로 남는다
	await failure.getByRole('button', { name: '다시 하기' }).click();
	await expect.poll(() => asked).toBe(2);
	await expect(failure).toBeVisible();
	await expect(toast(page)).toHaveCount(1);

	// 알림의 다시 하기. 받으면 목록이 보이고 알림은 걷힌다
	failing = false;
	await toast(page).getByRole('button', { name: '다시 하기' }).click();
	await expect(card(page, 'demo')).toBeVisible();
	expect(asked).toBe(3);
	await expect(failure).toHaveCount(0);
	await expect(toast(page)).toHaveCount(0);

	// 꼴이 맞지 않는 답도 받지 못한 것이다
	await page.unrouteAll({ behavior: 'wait' });
	await page.route('**/decks.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"decks":[]}' }));
	await page.reload();
	await expect(failure).toBeVisible();
	await expect(toast(page)).toHaveCount(1);
});

test('덱 목록 화면을 떠난 뒤에 끝난 받기는 실패 알림을 띄우지 않는다', async ({ page }) => {
	// 덱 목록 요청이 끝나고 그 뒤의 마이크로태스크(화면의 처리)까지 돈 횟수를 센다
	await page.addInitScript(() => {
		const original = window.fetch.bind(window);
		let settled = 0;
		Object.assign(window, { __settled: () => settled });
		const mark = (): void => {
			setTimeout(() => {
				settled += 1;
			}, 0);
		};
		window.fetch = (input, init) => {
			const pending = original(input, init);
			if (typeof input === 'string' && input.endsWith('/decks.json')) pending.then(mark, mark);
			return pending;
		};
	});
	let release = (): void => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	let asked = 0;
	await page.route('**/decks.json', async (route) => {
		asked += 1;
		await held;
		await route.fulfill({ status: 500, body: 'no' });
	});
	const settled = (): Promise<unknown> => page.evaluate(() => Reflect.apply(Reflect.get(window, '__settled'), window, []));

	await page.goto('/decks');
	// 브라우저가 목록을 묻기 시작했으면 하이드레이션이 끝났다
	await expect.poll(() => asked).toBe(1);
	await expect(page.getByTestId('deck-skeleton')).toBeVisible();
	// 사이드바로 장면 화면에 간다. 문서를 다시 읽지 않는 이동이다
	await page.evaluate(() => Object.assign(window, { __stayed: true }));
	await page.locator('[data-slot="sidebar"]').getByRole('link', { name: '장면' }).click();
	await expect(page).toHaveURL(/\/scenes$/);
	await expect(page.getByTestId('deck-list')).toHaveCount(0);
	expect(await page.evaluate(() => Reflect.get(window, '__stayed'))).toBe(true);

	release();
	await expect.poll(settled).toBe(1);
	// 알림을 띄웠다면 그려질 때까지 두 프레임을 넘긴다
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
	await expect(toast(page)).toHaveCount(0);
	expect(asked).toBe(1);
});

test('덱 목록을 읽지 못한 알림은 덱 화면을 떠나면 걷힌다', async ({ page }) => {
	await page.route('**/decks.json', (route) => route.fulfill({ status: 503, body: 'no' }));
	await page.goto('/decks');
	await expect(page.getByTestId('deck-list-failure')).toBeVisible();
	await expect(toast(page)).toHaveCount(1);
	await expect(toast(page)).toContainText('덱 목록을 읽지 못했습니다.');

	// 사이드바로 장면 화면에 간다. 덱 화면의 다시 하기는 거기서 할 일이 없다
	await page.locator('[data-slot="sidebar"]').getByRole('link', { name: '장면' }).click();
	await expect(page).toHaveURL(/\/scenes$/);
	await expect(page.getByTestId('deck-list')).toHaveCount(0);
	await expect(toast(page)).toHaveCount(0);
});

test('첫 목록을 받는 동안 빌드 알림이 와도 늦으면 뼈대가 뜬다', async ({ page }) => {
	// 알림 연결은 붙자마자 화면이 모르는 세대를 알린다. 그래서 첫 목록을 받는 도중에 다시 받기가 시작된다.
	// 알림이 뼈대의 문턱(300ms)보다 늦게 닿으면 뼈대는 이미 떠 있어, 이 시험은 알림이 시작한 받기가 뼈대를 막는지 가르지 못한다
	await page.route('**/events', (route) =>
		route
			.fulfill({
				status: 200,
				headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
				body: `retry: 60000\nevent: build\ndata: ${JSON.stringify({ ok: true, generation: 'ffffffffffffffff', themeErrors: [] })}\n\n`
			})
			.catch(() => {})
	);
	let release = (): void => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	let asked = 0;
	await page.route('**/decks.json', async (route) => {
		asked += 1;
		await held;
		await route.continue();
	});
	await page.goto('/decks');
	// 첫 받기와 알림이 시작한 받기
	await expect.poll(() => asked).toBe(2);
	const skeleton = page.getByTestId('deck-skeleton');
	await expect(skeleton).toBeVisible();
	await expect(page.locator('[data-deck-id="demo"]')).toHaveCount(0);

	release();
	await expect(card(page, 'demo')).toBeVisible();
	await expect(skeleton).toHaveCount(0);
});

test('거르개에 맞는 덱이 없으면 그렇게 적는다', async ({ page }) => {
	await openDecks(page, '/decks', 'demo');
	// 예제 내용의 덱은 demo 와 pages 둘이다
	await expect(page.getByTestId('deck-count')).toHaveText('덱 2개');
	await filter(page).fill('없는 덱');
	await expect(page.getByTestId('deck-list-no-match')).toHaveText('거르개에 맞는 덱이 없습니다.');
	await expect(page.getByTestId('deck-count')).toHaveText('2개 가운데 0개');
	await expect(card(page, 'demo')).toHaveCount(0);
	// 조작부 줄은 그대로다
	await expect(formGroup(page)).toBeVisible();
	await formItem(page, '표로 보기').click();
	await expect(page.getByTestId('deck-list-no-match')).toBeVisible();
	await expect(page.getByRole('table')).toHaveCount(0);
});

test('390px 폭에서 덱 목록이 가로로 넘치지 않는다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: NARROW });
	try {
		const page = await context.newPage();
		await openDecks(page, '/decks', 'demo');
		await expect(page.locator('[data-slot="sidebar-container"]')).toHaveCount(0);
		await expectNoHorizontalOverflow(page);
		// 카드 칸의 오른쪽 선은 목록의 끝 밖으로 한 칸 밀려 잘리므로, 목록과 카드 안의 그림 자리·제목을 잰다
		for (const [name, target] of [
			['목록', page.getByTestId('deck-list')],
			['그림 자리', page.locator('[data-deck-picture="demo"]')],
			['제목', card(page, 'demo').getByRole('link')]
		] as const) {
			const box = await target.boundingBox();
			expect(box, `${name}의 상자`).not.toBeNull();
			expect(box?.x ?? Number.NaN, `${name}의 왼쪽 끝(px)`).toBeGreaterThanOrEqual(0);
			expect((box?.x ?? Number.NaN) + (box?.width ?? Number.NaN), `${name}의 오른쪽 끝(px)`).toBeLessThanOrEqual(NARROW.width);
		}
		await expect(formGroup(page)).toBeInViewport();

		await formItem(page, '표로 보기').click();
		await expect(row(page, 'demo')).toBeVisible();
		await expectNoHorizontalOverflow(page);
		// 표는 본문보다 넓어 표 안에서 가로로 민다
		const scroller = page.locator('[data-slot="table-container"]');
		const widths = await scroller.evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth, right: el.getBoundingClientRect().right }));
		expect(widths.scroll).toBeGreaterThan(widths.client);
		expect(widths.right).toBeLessThanOrEqual(NARROW.width);
	} finally {
		await context.close();
	}
});

// ---------- 덱이 여럿인 목록 ----------

test.describe('덱이 여럿인 목록', () => {
	let site: Site;

	test.beforeAll(async () => {
		test.setTimeout(120_000);
		site = await openSite(async (root) => {
			await putDeck(root, 'quarterly-review', emptyDeck('quarterly-review', 'Quarterly Review'));
			await putDeck(root, 'warned-deck', warnedDeck('warned-deck', '경고가 붙은 덱'));
			await putDeck(root, 'broken-deck', '{ "v": 1');
		});
	});

	test.afterAll(async () => {
		await site?.close();
	});

	test('거르개에 쓴 글로 목록이 걸러지고 주소의 q 에 남는다', async ({ page }) => {
		await openDecks(page, `${site.hub.url}/decks`, 'demo');
		// 예제 내용의 둘(demo, pages)에 이 묶음이 더한 셋이다
		await expect(page.getByTestId('deck-card')).toHaveCount(5);
		await expect(page.getByTestId('deck-count')).toHaveText('덱 5개');

		// 제목을 대소문자 가리지 않고 거른다
		await filter(page).fill('QUARTER');
		await expect(page).toHaveURL(/\/decks\?q=QUARTER$/);
		await expect(page.getByTestId('deck-card')).toHaveCount(1);
		await expect(card(page, 'quarterly-review')).toBeVisible();
		await expect(page.getByTestId('deck-count')).toHaveText('5개 가운데 1개');

		// id 로도 거르고, 읽지 못한 덱은 id 로 거른다
		await filter(page).fill(' deck ');
		await expect(page.getByTestId('deck-card')).toHaveCount(2);
		await expect(card(page, 'warned-deck')).toBeVisible();
		await expect(card(page, 'broken-deck')).toBeVisible();

		// 다시 읽어도 거른 목록이다
		await page.reload();
		await expect(filter(page)).toHaveValue(' deck ');
		await expect(card(page, 'broken-deck')).toBeVisible();
		await expect(page.getByTestId('deck-card')).toHaveCount(2);

		// 비우면 주소에서 q 를 지운다
		await filter(page).fill('');
		await expect(page).toHaveURL(/\/decks$/);
		await expect(page.getByTestId('deck-card')).toHaveCount(5);
		await expect(page.getByTestId('deck-count')).toHaveText('덱 5개');
	});

	test('읽지 못한 덱은 그 카드(표에서는 그 줄)만 오류로 보이고 나머지는 보인다', async ({ page }) => {
		await openDecks(page, `${site.hub.url}/decks`, 'demo');
		const broken = card(page, 'broken-deck');
		await expect(broken).toContainText('읽지 못했습니다');
		await expect(broken).toContainText('broken-deck');
		await expect(broken.getByTestId('deck-issue')).toContainText('deck-shape');
		await expect(broken.getByRole('link')).toHaveCount(0);
		// 제목이나 캔버스를 지어내지 않는다
		await expect(broken).not.toContainText('1280');
		await expect(page.locator('[data-deck-picture="broken-deck"]')).toHaveCount(0);

		// 나머지 카드는 그대로 보인다
		for (const [id, title] of [
			['demo', DEMO_TITLE],
			['quarterly-review', 'Quarterly Review'],
			['warned-deck', '경고가 붙은 덱']
		]) {
			await expect(card(page, id).getByRole('link', { name: title })).toBeVisible();
			await expect(card(page, id)).not.toContainText('읽지 못했습니다');
		}
		await expect(card(page, 'quarterly-review')).toContainText('구간 0개');
		// 경고가 있는 덱은 경고 수와 규칙 이름, 글을 보인다
		const warned = card(page, 'warned-deck');
		await expect(warned.getByTestId('deck-warning-count')).toHaveText('경고 1');
		await expect(warned.getByTestId('deck-issue')).toContainText('unknown-scene');
		await expect(warned).toContainText('1280×800');

		await formItem(page, '표로 보기').click();
		const brokenRow = row(page, 'broken-deck');
		await expect(brokenRow).toContainText('읽지 못했습니다');
		await expect(brokenRow.getByTestId('deck-issue')).toContainText('deck-shape');
		await expect(brokenRow.getByRole('link')).toHaveCount(0);
		await expect(row(page, 'demo').getByRole('link', { name: DEMO_TITLE })).toBeVisible();
		await expect(row(page, 'warned-deck').getByTestId('deck-warning-count')).toHaveText('경고 1');
		await expect(row(page, 'quarterly-review')).not.toContainText('읽지 못했습니다');
	});

	test('카드의 플레이어가 그 덱의 첫 정지 자리를 그린다', async ({ page }) => {
		await page.setViewportSize(WIDE);
		await openDecks(page, `${site.hub.url}/decks`, 'demo');
		const state = pictureState(page, 'demo');
		await expect(state).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
		const frame = picture(page, 'demo').locator('iframe');
		await expect(frame).toHaveAttribute('src', '/decks/demo/card');
		await expect(frame).toBeVisible();
		// 무대 틀(16:9)을 꼭 맞게 채운다
		const [frameBox, stageBox] = await Promise.all([frame.boundingBox(), state.boundingBox()]);
		for (const key of ['x', 'y', 'width', 'height'] as const) {
			expect(Math.abs((frameBox?.[key] ?? Number.NaN) - (stageBox?.[key] ?? Number.NaN)), key).toBeLessThanOrEqual(1);
		}
		// 캡처 모드의 플레이어 문서이고, 덱의 첫 정지 자리(첫 구간의 처음)를 그렸다
		const doc = await (await frame.elementHandle())?.contentFrame();
		if (doc === null || doc === undefined) throw new Error('카드의 플레이어 문서가 없다');
		expect(await doc.evaluate(() => JSON.parse(document.getElementById('ph-boot')?.textContent ?? '{}').mode)).toBe('capture');
		expect(await stageSeen(doc)).toEqual({ shown: 1, heading: '작은 규칙이 무늬가 되기까지', pan: 0 });
		await expect(playerOf(page, 'demo').getByRole('heading', { name: '작은 규칙이 무늬가 되기까지' })).toBeVisible();
	});

	test('16:10 덱의 카드는 플레이어를 캔버스의 비율로 무대 틀 가운데에 가장 크게 놓는다', async ({ page }) => {
		await page.setViewportSize(WIDE);
		await openDecks(page, `${site.hub.url}/decks`, 'warned-deck');
		const frame = picture(page, 'warned-deck').locator('iframe');
		await expect(frame).toHaveCount(1, { timeout: WAIT });
		const [inner, outer] = await Promise.all([frame.boundingBox(), pictureState(page, 'warned-deck').boundingBox()]);
		if (inner === null || outer === null) throw new Error('카드의 플레이어나 무대 틀의 상자가 없다');
		// 캔버스(1280×800)의 비율이다
		expect(Math.abs(inner.width - (inner.height * 1280) / 800)).toBeLessThanOrEqual(1);
		// 높이를 채우고, 좌우에 같은 틈을 두고 틀 안에 든다
		expect(Math.abs(inner.height - outer.height)).toBeLessThanOrEqual(1);
		expect(Math.abs(inner.y - outer.y)).toBeLessThanOrEqual(1);
		const left = inner.x - outer.x;
		const right = outer.x + outer.width - (inner.x + inner.width);
		expect(left).toBeGreaterThan(1);
		expect(Math.abs(left - right)).toBeLessThanOrEqual(1);
	});

	test('구간이 없는 덱의 카드는 플레이어를 띄우지 않고 그림 자리에 구간이 없다고 적는다', async ({ page }) => {
		const asked: string[] = [];
		page.on('request', (request) => {
			const path = new URL(request.url()).pathname;
			if (path.endsWith('/card')) asked.push(path);
		});
		await page.setViewportSize(WIDE);
		await openDecks(page, `${site.hub.url}/decks`, 'quarterly-review');
		const empty = pictureState(page, 'quarterly-review');
		await expect(empty).toHaveAttribute('data-picture', 'no-segments');
		await expect(empty).toHaveText('구간이 없습니다');
		// 같은 화면의 다른 카드는 플레이어를 띄워 그린다
		await expect(pictureState(page, 'demo')).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
		await expect(picture(page, 'quarterly-review').locator('iframe')).toHaveCount(0);
		expect(asked).toContain('/decks/demo/card');
		expect(asked).not.toContain('/decks/quarterly-review/card');
		// 카드의 링크는 그대로 제목 하나다
		await expect(card(page, 'quarterly-review').getByRole('link')).toHaveCount(1);
	});

	test('카드의 플레이어는 초점과 키 입력을 받지 않는다', async ({ page }) => {
		await page.setViewportSize(WIDE);
		await openDecks(page, `${site.hub.url}/decks`, 'demo');
		await expect(pictureState(page, 'demo')).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
		const frame = picture(page, 'demo').locator('iframe');
		await expect(frame).toHaveAttribute('tabindex', '-1');
		await expect(frame).toHaveAttribute('aria-hidden', 'true');
		expect(await frame.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');
		const doc = await (await frame.elementHandle())?.contentFrame();
		if (doc === null || doc === undefined) throw new Error('카드의 플레이어 문서가 없다');
		// 플레이어 문서에 닿은 키를 센다
		await doc.evaluate(() => {
			Object.assign(window, { __keys: 0 });
			document.addEventListener('keydown', () => Object.assign(window, { __keys: Number(Reflect.get(window, '__keys')) + 1 }), true);
		});
		const keys = (): Promise<unknown> => doc.evaluate(() => Reflect.get(window, '__keys'));
		/** 플레이어 문서가 스스로 초점을 가져간다(오류 화면이 그렇다). 가져간 바로 그때 그 문서가 초점을 가졌는지 돌려준다 */
		const takeFocus = (): Promise<boolean> =>
			doc.evaluate(() => {
				const screen = document.createElement('main');
				screen.tabIndex = -1;
				document.body.append(screen);
				screen.focus();
				return document.hasFocus();
			});

		// 허브 화면에 친 키는 플레이어 문서에 닿지 않는다
		await page.evaluate(() => {
			if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
		});
		for (const key of ['ArrowRight', 'ArrowLeft', 'Enter']) await page.keyboard.press(key);
		expect(await keys()).toBe(0);

		// 허브 화면에 초점을 가진 요소가 없을 때 플레이어 문서가 초점을 가져가면 iframe 에서 초점을 뺀다. 그 뒤에 친 키도 닿지 않는다
		expect(await takeFocus()).toBe(true);
		await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('BODY');
		expect(await doc.evaluate(() => document.hasFocus())).toBe(false);
		for (const key of ['ArrowRight', 'ArrowLeft', 'Enter']) await page.keyboard.press(key);
		expect(await keys()).toBe(0);

		// 플레이어 문서가 스스로 초점을 가져가려 해도 거르개의 초점과 입력이 그대로다
		await filter(page).focus();
		expect(await takeFocus()).toBe(true);
		await expect(filter(page)).toBeFocused();
		await page.keyboard.type('de');
		await expect(filter(page)).toHaveValue('de');
		await expect(pictureState(page, 'demo')).toHaveAttribute('data-picture', 'drawn');

		// Tab 으로 화면을 돌아도 초점이 플레이어에 들어가지 않는다
		for (let step = 0; step < 30; step += 1) {
			await page.keyboard.press('Tab');
			expect(await page.evaluate(() => document.activeElement?.tagName), `Tab ${step + 1}번째`).not.toBe('IFRAME');
		}
		expect(await doc.evaluate(() => document.hasFocus())).toBe(false);
		expect(await keys()).toBe(0);
	});
});

// ---------- 덱이 한도보다 많은 목록 ----------

test.describe('덱이 한도보다 많은 목록', () => {
	/** 시험 허브의 카드 플레이어 한도 */
	const LIMIT = 3;
	/** demo 덱을 옮긴 덱 스물넷. 문서 차례로 demo 앞에 선다 */
	const IDS = Array.from({ length: 24 }, (_, n) => `deck-${String(n + 1).padStart(2, '0')}`);
	let site: Site;

	test.beforeAll(async () => {
		test.setTimeout(120_000);
		site = await openSite(
			async (root) => {
				for (const id of IDS) await copyDemo(root, id, `무늬 ${id.slice(5)}`);
			},
			{ HUB_CARD_PLAYER_LIMIT: String(LIMIT) }
		);
	});

	test.afterAll(async () => {
		await site?.close();
	});

	const scrollTo = (page: Page, where: 'top' | 'middle' | 'bottom'): Promise<void> =>
		page.evaluate((to) => {
			const height = document.documentElement.scrollHeight;
			window.scrollTo(0, to === 'top' ? 0 : to === 'middle' ? height / 2 : height);
		}, where);

	/** 플레이어가 붙은 카드가 한도만큼이고 모두 화면 안에 있을 때까지 기다리고, 붙은 카드의 id 를 돌려준다 */
	async function settledSeats(page: Page): Promise<string[]> {
		let seated: string[] = [];
		await expect
			.poll(
				async () => {
					const seats = await seatsOnScreen(page);
					seated = seats.seated;
					return { count: seats.seated.length, offscreen: seats.offscreen };
				},
				{ timeout: WAIT }
			)
			.toEqual({ count: LIMIT, offscreen: [] });
		return seated;
	}

	test('한도보다 덱이 많은 목록에서 처음 열었을 때와 스크롤한 뒤에 플레이어가 붙은 카드가 모두 화면 안에 있고, 그 수가 한도를 넘지 않는다', async ({
		page
	}) => {
		await page.setViewportSize(WIDE);
		await openDecks(page, `${site.hub.url}/decks`, 'deck-01');
		// 처음에는 문서 차례로 앞의 카드가 자리를 받는다
		expect(await settledSeats(page)).toEqual(['deck-01', 'deck-02', 'deck-03']);
		// 보이지만 자리가 없는 카드는 글 없는 빈 무대 틀이다
		const over = pictureState(page, 'deck-04');
		await expect(over).toBeInViewport();
		await expect(over).toHaveAttribute('data-picture', 'unseated');
		await expect(over).toHaveText('');
		await expect(picture(page, 'deck-04').locator('iframe')).toHaveCount(0);

		await scrollTo(page, 'middle');
		await expect(picture(page, 'deck-01').locator('iframe')).toHaveCount(0);
		const middle = await settledSeats(page);
		expect(middle).not.toContain('deck-01');

		await scrollTo(page, 'bottom');
		await expect(picture(page, middle[0] ?? '').locator('iframe')).toHaveCount(0);
		const bottom = await settledSeats(page);
		expect(bottom).not.toEqual(middle);
		// 플레이어가 붙은 카드는 그 덱의 첫 정지 자리를 그린다
		for (const id of bottom) await expect(pictureState(page, id)).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
		await expect(page.locator('iframe')).toHaveCount(LIMIT);
	});

	test('스크롤·거르기·표로 바꾸기 뒤에 화면 밖 카드와 걸러진 카드의 플레이어가 걷히고, 표 보기에는 플레이어가 없다', async ({ page }) => {
		await page.setViewportSize(WIDE);
		await openDecks(page, `${site.hub.url}/decks`, 'deck-01');
		expect(await settledSeats(page)).toEqual(['deck-01', 'deck-02', 'deck-03']);

		// 화면 밖으로 나간 카드의 플레이어는 DOM 에서 걷힌다
		await scrollTo(page, 'bottom');
		for (const id of ['deck-01', 'deck-02', 'deck-03']) await expect(picture(page, id).locator('iframe')).toHaveCount(0);
		await settledSeats(page);
		await expect(page.locator('iframe')).toHaveCount(LIMIT);

		// 다시 올라오면 앞의 카드가 다시 자리를 받는다
		await scrollTo(page, 'top');
		expect(await settledSeats(page)).toEqual(['deck-01', 'deck-02', 'deck-03']);

		// 걸러진 카드의 플레이어는 카드와 함께 걷히고, 남은 카드가 문서 차례로 자리를 받는다
		await filter(page).fill('deck-1');
		await expect(page.getByTestId('deck-card')).toHaveCount(10);
		expect(await settledSeats(page)).toEqual(['deck-10', 'deck-11', 'deck-12']);
		await expect(page.locator('iframe')).toHaveCount(LIMIT);

		// 표 보기에는 플레이어가 하나도 없다
		await formItem(page, '표로 보기').click();
		await expect(row(page, 'deck-10')).toBeVisible();
		await expect(page.locator('iframe')).toHaveCount(0);

		// 카드로 돌아오면 다시 띄운다
		await formItem(page, '카드로 보기').click();
		expect(await settledSeats(page)).toEqual(['deck-10', 'deck-11', 'deck-12']);
	});

	test('플레이어가 그리지 못한 카드는 그 카드만 알리고 나머지 카드는 그린다', async ({ page }) => {
		await page.route('**/decks/deck-02/card', (route) =>
			route.fulfill({ status: 503, contentType: 'text/plain; charset=utf-8', body: '아직 성공한 세대가 없어 발표 화면을 낼 수 없다.' })
		);
		await page.setViewportSize(WIDE);
		await openDecks(page, `${site.hub.url}/decks`, 'deck-01');
		const failed = pictureState(page, 'deck-02');
		await expect(failed).toHaveAttribute('data-picture', 'failed', { timeout: WAIT });
		await expect(failed).toHaveText('그리지 못했습니다');
		// 읽지 못한 덱의 카드처럼 아이콘과 글이 함께 선다
		await expect(failed.locator('svg')).toHaveCount(1);
		await expect(failed.locator('svg')).toBeVisible();
		for (const id of ['deck-01', 'deck-03']) {
			await expect(pictureState(page, id)).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
		}
		// 그 카드에서만 알린다. 알림 띄우기나 다른 카드의 글은 없다
		await expect(page.getByText('그리지 못했습니다')).toHaveCount(1);
		await expect(toast(page)).toHaveCount(0);
		// 못 그린 카드도 발표 링크는 그대로다
		await expect(card(page, 'deck-02').getByRole('link')).toHaveCount(1);
	});

	test('새 세대 알림을 받아 목록을 다시 읽어도, 문서 차례보다 뒤에서 자리를 지키던 카드가 자리를 그대로 지키고 새 세대의 문서를 그린다', async ({
		page
	}) => {
		test.setTimeout(150_000);
		await page.setViewportSize(WIDE);
		await openDecks(page, `${site.hub.url}/decks`, 'deck-01');
		expect(await settledSeats(page)).toEqual(['deck-01', 'deck-02', 'deck-03']);

		// 둘째 줄의 그림 자리가 조작부 줄 바로 아래에 오게 내린다. 첫째 줄은 가려져 둘째 줄의 앞 카드들이 자리를 받는다
		const firstRow = await page.evaluate(() => {
			const tops = [...document.querySelectorAll('[data-deck-picture]')].map((el) => el.getBoundingClientRect().top);
			return tops.filter((top) => top === tops[0]).length;
		});
		const held = IDS.slice(firstRow, firstRow + LIMIT);
		const toolbarBottom = (): Promise<number> =>
			page.evaluate(() => document.querySelector('[data-testid="deck-toolbar"]')?.getBoundingClientRect().bottom ?? 0);
		const scrollBy = async (id: string, edge: 'top' | 'bottom', gap: number): Promise<void> => {
			const bar = await toolbarBottom();
			await page.evaluate(
				({ id, edge, at }) => {
					const box = document.querySelector(`[data-deck-picture="${id}"]`)?.getBoundingClientRect();
					window.scrollBy(0, (box?.[edge] ?? 0) - at);
				},
				{ id, edge, at: bar + gap }
			);
		};
		await scrollBy(held[0] ?? '', 'top', 4);
		expect(await settledSeats(page)).toEqual(held);
		for (const id of held) await expect(pictureState(page, id)).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });

		// 조금 올려 첫째 줄의 그림 자리 아래쪽이 보이게 한다. 보이는 카드가 문서 차례로 앞에 생겨도 자리를 가진 카드가 자리를 지킨다
		await scrollBy('deck-01', 'bottom', 40);
		for (const id of IDS.slice(0, firstRow)) {
			await expect(pictureState(page, id)).toBeInViewport();
			await expect(pictureState(page, id)).toHaveAttribute('data-picture', 'unseated');
		}
		expect(await settledSeats(page)).toEqual(held);
		const first = await page.getByTestId('deck-list').getAttribute('data-generation');
		for (const id of held) expect(await playerGeneration(page, id)).toBe(first);

		// 이제부터 붙고 걷히는 플레이어를 카드마다 적는다
		await page.evaluate(() => {
			const log: string[] = [];
			Object.assign(window, { __frames: log });
			new MutationObserver((records) => {
				for (const record of records) {
					// 걷힌 iframe 은 이미 문서 밖이므로 카드는 걷어 낸 부모(record.target)에서 찾는다
					const parent = record.target instanceof Element ? record.target.closest('[data-deck-picture]') : null;
					const id = parent?.getAttribute('data-deck-picture') ?? '';
					for (const node of record.addedNodes) if (node instanceof HTMLIFrameElement) log.push(`added ${id}`);
					for (const node of record.removedNodes) if (node instanceof HTMLIFrameElement) log.push(`removed ${id}`);
				}
			}).observe(document.body, { childList: true, subtree: true });
		});

		const scene = join(site.root, 'scenes', 'sample-card', 'Scene.svelte');
		await writeFile(scene, `${await readFile(scene, 'utf8')}\n<!-- 자리 고침 -->\n`);
		const list = page.getByTestId('deck-list');
		await expect(list).not.toHaveAttribute('data-generation', first ?? '', { timeout: WAIT });
		const next = (await list.getAttribute('data-generation')) ?? '';
		for (const id of held) {
			await expect.poll(() => playerGeneration(page, id), { timeout: WAIT }).toBe(next);
			await expect(pictureState(page, id)).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
		}
		expect(await settledSeats(page)).toEqual(held);
		// 자리를 가진 카드마다 새 세대의 문서를 한 번 띄웠고, 그 밖의 카드에는 플레이어가 붙지 않았다
		const frames = await page.evaluate(() => {
			const log: unknown = Reflect.get(window, '__frames');
			return Array.isArray(log) ? log.map(String).sort() : [];
		});
		expect(frames).toEqual(held.flatMap((id) => [`added ${id}`, `removed ${id}`]).sort());
	});
});

// ---------- 덱이 없는 목록 ----------

test.describe('덱이 없는 목록', () => {
	let site: Site;

	test.beforeAll(async () => {
		test.setTimeout(120_000);
		site = await openSite(async (root) => {
			await rm(join(root, 'decks'), { recursive: true, force: true });
		});
	});

	test.afterAll(async () => {
		await site?.close();
	});

	test('덱이 없는 목록은 덱이 없다는 문장과 덱을 두는 법을 적은 문서 링크를 보인다', async ({ page }) => {
		await page.goto(`${site.hub.url}/decks`);
		const empty = page.getByTestId('deck-list-empty');
		await expect(empty).toBeVisible({ timeout: WAIT });
		await expect(empty).toContainText('덱이 없습니다.');
		await expect(empty).toContainText('내용 폴더의 decks/ 아래에 덱 폴더를 두면 여기에 보입니다.');
		await expect(empty.locator('code')).toHaveText('decks/');
		const guide = empty.getByRole('link', { name: '덱 작성 문서' });
		await expect(guide).toHaveAttribute('href', GUIDE);
		await expect(guide).toHaveAttribute('target', '_blank');
		await expect(guide.locator('svg')).toHaveCount(0);
		// 기본 상태에서 밑줄이 있어 글과 구별된다
		expect(await guide.evaluate((el) => getComputedStyle(el).textDecorationLine)).toContain('underline');
		// 조작부 줄은 그대로 둔다
		await expect(filter(page)).toBeVisible();
		await expect(formGroup(page)).toBeVisible();
		await expect(page.getByTestId('deck-count')).toHaveText('덱 0개');
	});
});

// ---------- 새 세대 ----------

test.describe('제목이 빈 덱', () => {
	/** 제목이 빈 글인 덱과 공백뿐인 덱 */
	const BLANK = ['blank-title', 'space-title'];
	let site: Site;

	test.beforeAll(async () => {
		test.setTimeout(120_000);
		site = await openSite(async (root) => {
			await copyDemo(root, 'blank-title', '');
			await putDeck(root, 'space-title', emptyDeck('space-title', '   '));
		});
	});

	test.afterAll(async () => {
		await site?.close();
	});

	test('제목이 비었거나 공백뿐인 덱은 읽지 못한 덱으로 보이고, 이름 없는 링크를 그리지 않는다', async ({ page }) => {
		await page.setViewportSize(WIDE);
		await openDecks(page, `${site.hub.url}/decks`, 'demo');
		// 덱 검사가 제목을 거절하므로, 격자와 표 어디에도 높이가 0 이거나 이름이 없는 발표 링크가 생기지 않는다
		const unreadable = async (item: Locator, id: string): Promise<void> => {
			await expect(item, id).toContainText('읽지 못했습니다');
			await expect(item, id).toContainText(id);
			await expect(item.getByTestId('deck-issue'), id).toContainText('deck-shape');
			await expect(item.getByRole('link'), id).toHaveCount(0);
		};

		for (const id of BLANK) {
			await unreadable(card(page, id), id);
			await expect(page.locator(`[data-deck-picture="${id}"]`)).toHaveCount(0);
		}
		await formItem(page, '표로 보기').click();
		for (const id of BLANK) await unreadable(row(page, id), id);
		// 제목이 있는 덱은 그대로 열 수 있다
		await expect(row(page, 'demo').getByRole('link', { name: DEMO_TITLE })).toBeVisible();
	});
});

test.describe('새 세대', () => {
	let site: Site;

	test.beforeAll(async () => {
		test.setTimeout(120_000);
		site = await openSite(async () => {});
	});

	test.afterAll(async () => {
		await site?.close();
	});

	test('새 세대 알림을 받으면 목록이 조용히 다시 읽힌다', async ({ page }) => {
		test.setTimeout(150_000);
		await page.setViewportSize(WIDE);
		let failing = false;
		await page.route('**/decks.json', async (route) => {
			if (failing) await route.fulfill({ status: 500, body: 'no' });
			else await route.continue();
		});
		await openDecks(page, `${site.hub.url}/decks`, 'demo');
		const list = page.getByTestId('deck-list');
		const first = (await list.getAttribute('data-generation')) ?? '';
		expect(first).not.toBe('');
		// 뼈대가 한 번이라도 뜨면 적는다
		await page.evaluate(() => {
			const seen: string[] = [];
			Object.assign(window, { __skeletons: seen });
			new MutationObserver(() => {
				if (document.querySelector('[data-testid="deck-skeleton"]') !== null) seen.push('skeleton');
			}).observe(document.body, { childList: true, subtree: true });
		});
		const skeletons = (): Promise<unknown> => page.evaluate(() => Reflect.get(window, '__skeletons'));

		// 덱 폴더의 바뀜은 알리지 않는다. 장면을 고쳐 새 세대를 만들면 목록을 다시 받아 새 덱이 보인다
		await putDeck(site.root, 'added-later', emptyDeck('added-later', '나중에 더한 덱'));
		const scene = join(site.root, 'scenes', 'sample-card', 'Scene.svelte');
		const original = await readFile(scene, 'utf8');
		await writeFile(scene, `${original}\n<!-- 첫째 고침 -->\n`);
		await expect(card(page, 'added-later')).toBeVisible({ timeout: WAIT });
		// 레이아웃도 다시 읽어 화면이 아는 세대가 새 세대가 된다
		await expect(list).not.toHaveAttribute('data-generation', first);
		const second = (await list.getAttribute('data-generation')) ?? '';
		await expect(card(page, 'demo')).toBeVisible();
		expect(await skeletons()).toEqual([]);

		// 앞 목록이 있는 채로 조용히 다시 받기가 실패하면 앞 목록을 그대로 두고 알림만 띄운다
		failing = true;
		await writeFile(scene, `${original}\n<!-- 둘째 고침 -->\n`);
		await expect(toast(page)).toHaveCount(1, { timeout: WAIT });
		await expect(toast(page)).toContainText('덱 목록을 읽지 못했습니다.');
		await expect(list).not.toHaveAttribute('data-generation', second);
		await expect(card(page, 'added-later')).toBeVisible();
		await expect(card(page, 'demo')).toBeVisible();
		await expect(page.getByTestId('deck-list-failure')).toHaveCount(0);
		expect(await skeletons()).toEqual([]);
	});

	test('빌드 알림으로 다시 읽는 동안 거르개에 글을 쳤다 지우고 다시 쳐도 새 세대를 알고, 친 글이 남는다', async ({ page }) => {
		test.setTimeout(150_000);
		await page.setViewportSize(WIDE);
		await openDecks(page, `${site.hub.url}/decks`, 'demo');
		const list = page.getByTestId('deck-list');
		const first = (await list.getAttribute('data-generation')) ?? '';
		expect(first).not.toBe('');

		// 레이아웃 다시 읽기(페이지 데이터 요청)를 하나씩 붙잡아 둔다. 글을 다 치고 나면 붙잡지 않는다
		const held: (() => void)[] = [];
		let holding = true;
		await page.route('**/__data.json*', async (route) => {
			if (holding) await new Promise<void>((resolve) => held.push(resolve));
			await route.continue();
		});
		const scene = join(site.root, 'scenes', 'sample-card', 'Scene.svelte');
		await writeFile(scene, `${await readFile(scene, 'utf8')}\n<!-- 거르는 동안 고침 -->\n`);

		// 다시 읽기가 붙잡힐 때마다 거르개에 글자 하나를 쳤다가 지우고 놓아 준다. 보기 상태를 얕게 바꾸는 두 이동이 붙잡힌 다시 읽기를
		// 버리고, 화면은 다시 읽는다. 놓아 줄 때의 주소는 읽기 전과 같다. 이동 없이 다시 읽는 횟수의 위 끝(넷)만큼 되풀이한 뒤,
		// 다섯째에는 글자를 치기만 하고 놓아 준다. 이때의 주소는 읽기 전과 다르다
		const ROUND_TRIPS = 4;
		let released = 0;
		for (let round = 1; round <= ROUND_TRIPS; round++) {
			await expect.poll(() => held.length, { timeout: WAIT }).toBeGreaterThan(released);
			await filter(page).press('d');
			await expect(page).toHaveURL(/\/decks\?q=d$/);
			await filter(page).press('Backspace');
			await expect(page).toHaveURL(/\/decks$/);
			while (released < held.length) held[released++]?.();
		}
		await expect.poll(() => held.length, { timeout: WAIT }).toBeGreaterThan(released);
		await filter(page).press('d');
		await expect(page).toHaveURL(/\/decks\?q=d$/);
		holding = false;
		while (released < held.length) held[released++]?.();

		await expect(list).not.toHaveAttribute('data-generation', first, { timeout: WAIT });
		// 다시 읽는 동안 친 글과 그 주소가 새 세대에서도 그대로다
		await expect(page).toHaveURL(/\/decks\?q=d$/);
		await expect(filter(page)).toHaveValue('d');
		await expect(card(page, 'demo')).toBeVisible();
	});

	test('끝나지 않는 페이지 이동 위에서 링크를 다시 누르고 거르개를 쳐도, 다시 읽어 새 세대를 안다', async ({ page }) => {
		test.setTimeout(150_000);
		await page.setViewportSize(WIDE);
		await openDecks(page, `${site.hub.url}/decks`, 'demo');
		const list = page.getByTestId('deck-list');
		const first = (await list.getAttribute('data-generation')) ?? '';
		expect(first).not.toBe('');

		// 장면 화면으로 가는 이동의 페이지 데이터는 맨 끝에 놓아 줄 때까지 붙잡아 그 이동이 끝나지 않게 한다. 덱 화면의 레이아웃 다시 읽기는
		// 하나씩 붙잡아 둔다. 거르개를 치고 나면 붙잡지 않는다
		const stuck: { request: Request; release(): void }[] = [];
		const held: (() => void)[] = [];
		let holding = true;
		await page.route('**/__data.json*', async (route) => {
			const request = route.request();
			if (new URL(request.url()).pathname.startsWith('/scenes/')) await new Promise<void>((release) => stuck.push({ request, release }));
			else if (holding) await new Promise<void>((resolve) => held.push(resolve));
			await route.continue();
		});
		// 링크는 자판으로 누른다. 포인터를 올리면 SvelteKit 이 페이지 데이터를 미리 읽어 두고 뒤의 이동들이 그 요청 하나를 함께 써서,
		// 새 이동이 시작됐는지를 요청의 수로 알 수 없다
		const scenes = page.locator('[data-slot="sidebar"]').getByRole('link', { name: '장면' });
		const leave = async (nth: number): Promise<void> => {
			await scenes.focus();
			await page.keyboard.press('Enter');
			await expect.poll(() => stuck.length, { timeout: WAIT }).toBe(nth);
			await expect(page).toHaveURL(/\/decks$/);
		};
		await leave(1);

		const scene = join(site.root, 'scenes', 'sample-card', 'Scene.svelte');
		await writeFile(scene, `${await readFile(scene, 'utf8')}\n<!-- 다른 화면으로 가는 동안 고침 -->\n`);

		// 다시 읽기가 붙잡힐 때마다 같은 링크를 다시 누르고 놓아 준다. 앞 이동이 끝나지 않았으므로 화면은 새 이동의 시작을 듣지 못하는데,
		// 새 이동은 붙잡힌 다시 읽기를 버린다. 넷째에는 거르개에 글자를 친다. 얕은 이동이 앞 이동들을 밀어내고 끝나며 다시 읽기를 버린다.
		// 버려진 다시 읽기가 이동 없이 다시 읽는 횟수의 위 끝(넷)과 같다
		const AGAIN = 3;
		let released = 0;
		for (let round = 1; round <= AGAIN; round++) {
			await expect.poll(() => held.length, { timeout: WAIT }).toBeGreaterThan(released);
			await leave(round + 1);
			while (released < held.length) held[released++]?.();
		}
		await expect.poll(() => held.length, { timeout: WAIT }).toBeGreaterThan(released);
		await filter(page).press('d');
		await expect(page).toHaveURL(/\/decks\?q=d$/);
		holding = false;
		while (released < held.length) held[released++]?.();

		await expect(list).not.toHaveAttribute('data-generation', first, { timeout: WAIT });
		await expect(filter(page)).toHaveValue('d');
		await expect(card(page, 'demo')).toBeVisible();
		// 밀려난 이동들의 페이지 데이터를 놓아 주고 브라우저가 그 응답(200)을 끝까지 받기를 기다린다. 다 받은 뒤에도 덱 화면이다
		const late = stuck.map(async ({ request }) => {
			const response = await request.response();
			return { url: request.url(), status: response?.status(), failure: await response?.finished() };
		});
		for (const { release } of stuck) release();
		expect(await Promise.all(late)).toEqual(stuck.map(({ request }) => ({ url: request.url(), status: 200, failure: null })));
		await expect(page).toHaveURL(/\/decks\?q=d$/);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('덱');
	});

	test('새 세대 알림을 받으면 카드의 플레이어가 새 세대의 문서로 바뀐다', async ({ page }) => {
		test.setTimeout(150_000);
		await page.setViewportSize(WIDE);
		// 알림 연결은 목록 화면의 것 하나다. 카드의 플레이어 문서는 알림을 구독하지 않는다
		const streams: string[] = [];
		page.on('request', (request) => {
			if (new URL(request.url()).pathname === '/events') streams.push(request.frame() === page.mainFrame() ? 'list' : 'player');
		});
		await openDecks(page, `${site.hub.url}/decks`, 'demo');
		const list = page.getByTestId('deck-list');
		await expect(pictureState(page, 'demo')).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
		const first = (await list.getAttribute('data-generation')) ?? '';
		expect(first).not.toBe('');
		expect(await playerGeneration(page, 'demo')).toBe(first);

		const scene = join(site.root, 'scenes', 'sample-card', 'Scene.svelte');
		await writeFile(scene, `${await readFile(scene, 'utf8')}\n<!-- 카드 고침 -->\n`);
		await expect(list).not.toHaveAttribute('data-generation', first, { timeout: WAIT });
		const next = (await list.getAttribute('data-generation')) ?? '';
		await expect.poll(() => playerGeneration(page, 'demo'), { timeout: WAIT }).toBe(next);
		await expect(pictureState(page, 'demo')).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
		expect(streams).toEqual(['list']);
	});
});
