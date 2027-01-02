import { readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Locator, type Page, type Request, type Route } from '@playwright/test';
import sharp from 'sharp';
import { copyExampleContent } from '../helpers/build.ts';
import { deckMenu, deckMenuItem } from '../helpers/deck-menu.ts';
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
const filter = (page: Page): Locator => page.getByRole('searchbox', { name: '덱 검색' });
const formGroup = (page: Page): Locator => page.getByRole('group', { name: '보기 방식' });
const formItem = (page: Page, name: '카드로 보기' | '표로 보기'): Locator => formGroup(page).getByRole('radio', { name });
const toast = (page: Page): Locator => page.locator('[data-sonner-toast]');
const picture = (page: Page, id: string): Locator => page.locator(`[data-deck-picture="${id}"]`);
/** 그 카드의 그림 자리 상태(drawing, drawn, failed, no-segments)를 적은 요소 */
const pictureState = (page: Page, id: string): Locator => picture(page, id).locator('[data-picture]');
const imageOf = (page: Page, id: string): Locator => picture(page, id).locator('img');
const isDemoPresent = (url: URL): boolean => url.pathname === '/decks/demo/present';
const demoPng = join(import.meta.dirname, 'present.spec.ts-snapshots', 'stop-1-chrome-linux.png');

/** 목록을 위해 청한 덱 그림과 카드 문서의 경로를 모은다 */
function pictureRequests(page: Page): string[] {
	const paths: string[] = [];
	page.on('request', (request) => {
		const path = new URL(request.url()).pathname;
		if (path.includes('/thumbnails/') || path.endsWith('/card')) paths.push(path);
	});
	return paths;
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

/** 덱을 그 날에 고친 것으로 적는다. 사본은 Git 저장소가 아니라서 파일의 때가 목록의 차례가 된다 */
const editedAt = (root: string, id: string, day: number): Promise<void> => {
	const at = new Date(Date.UTC(2026, 0, day));
	return utimes(join(root, 'decks', id, 'deck.json'), at, at);
};

/** 화면에 놓인 덱의 차례 */
const order = (page: Page, testId: 'deck-card' | 'deck-row'): Promise<(string | undefined)[]> =>
	page.getByTestId(testId).evaluateAll((decks) => decks.map((deck) => deck.dataset.deckId));

/** 예제 내용을 복사해 prepare 로 고친 뒤 허브를 띄운다. */
async function openSite(prepare: (root: string) => Promise<void>): Promise<Site> {
	const content = await copyExampleContent();
	let hub: Hub;
	try {
		await prepare(content.root);
		hub = await startHub({ content: content.root });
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

/** 카드 그림은 키보드 순서에서 빠지고 제목, 편집, 발표 링크는 각각 하나씩 남는다. */
async function expectDeckLinks(item: Locator, id: string) {
	await expect(item.getByRole('link')).toHaveCount(3);
	for (const link of ['deck-edit', 'deck-edit-button']) await expect(item.getByTestId(link)).toHaveAttribute('href', '/decks/' + id + '/edit');
	await expect(item.getByTestId('deck-present')).toHaveAttribute('href', '/decks/' + id + '/present');
}

for (const form of ['카드', '표']) {
	test(form + '의 발표는 새 창에서, 제목은 현재 창에서 편집기를 연다', async ({ page, context }) => {
		await openDecks(page, '/decks', 'demo');
		if (form === '표') await formItem(page, '표로 보기').click();
		const item = form === '표' ? row(page, 'demo') : card(page, 'demo');
		await expectDeckLinks(item, 'demo');
		await expect(page.getByRole('button', { name: '새 덱' })).toBeDisabled();
		// 읽기 전용이어도 파일은 받을 수 있다
		await deckMenu(item, DEMO_TITLE).click();
		for (const [name, disabled] of [['복제', 'true'], ['내보내기…', null], ['에이전트용 주소 복사', null], ['삭제', 'true']] as const) {
			const entry = page.getByRole('menuitem', { name, exact: true });
			if (disabled) await expect(entry).toHaveAttribute('aria-disabled', disabled);
			else await expect(entry).not.toHaveAttribute('aria-disabled', 'true');
		}
		await page.keyboard.press('Escape');
		const title = item.getByTestId('deck-edit');
		await expect(title).toHaveText(DEMO_TITLE);
		await expect(title).toHaveAccessibleName(DEMO_TITLE);
		await expect(title.locator('svg')).toHaveCount(0);
		await expect(item.getByTestId('deck-edit-button')).toHaveAccessibleName(DEMO_TITLE + ' 편집');
		const present = item.getByTestId('deck-present');
		await expect(present).toHaveAccessibleName(DEMO_TITLE + ' 발표 (새 탭)');
		await expect(present).toHaveAttribute('target', '_blank');
		await expect(present).toHaveAttribute('rel', 'external noopener');
		const list = page.url();
		const opened = context.waitForEvent('page');
		await present.click();
		const presenter = await opened;
		await presenter.waitForURL(isDemoPresent);
		await presenter.close();
		await expect(page).toHaveURL(list);

		await title.click();
		await expect(page).toHaveURL((url) => url.pathname === '/decks/demo/edit');
		await expect(page.locator('[data-deck-editor="demo"]')).toBeVisible();
		for (const name of ['슬라이드 추가', '슬라이드 복제', '슬라이드 삭제']) {
			await expect(page.getByRole('button', { name, exact: true })).toBeDisabled();
		}
	});
}

test('카드의 그림도 현재 창에서 편집기를 연다', async ({ page }) => {
	await openDecks(page, '/decks', 'demo');
	await picture(page, 'demo').click({ position: { x: 20, y: 20 } });
	await expect(page).toHaveURL((url) => url.pathname === '/decks/demo/edit');
	await expect(page.locator('[data-deck-editor="demo"]')).toBeVisible();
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
	await expect(card(page, 'demo').locator('[data-bake="ready"]')).toHaveText('발표 가능');
	await expect(page.getByRole('table')).toHaveCount(0);
	await expect(formItem(page, '카드로 보기')).toHaveAttribute('aria-checked', 'true');
	await expect(formItem(page, '표로 보기')).toHaveAttribute('aria-checked', 'false');

	await formItem(page, '표로 보기').click();
	await expect(page).toHaveURL(/\/decks\?view=table$/);
	await expect(row(page, 'demo')).toBeVisible();
	await expect(row(page, 'demo').locator('[data-bake="ready"]')).toHaveText('발표 가능');
	await expect(card(page, 'demo')).toHaveCount(0);
	// 구간 수가 표의 열에 보인다
	await expect(row(page, 'demo').getByRole('cell').nth(5)).toHaveText('4');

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
	await expect(card(page, 'demo')).toContainText('슬라이드 4장');
});

test('첫 목록을 받지 못하면 목록 자리에만 실패와 다시 불러오기가 보이고, 다시 받으면 목록이 보인다', async ({ page }) => {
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
	await expect(failure).toContainText('덱 목록을 불러오지 못했습니다.');
	expect(asked).toBe(1);

	// 또 실패해도 같은 말을 알림으로 겹쳐 띄우지 않는다
	await failure.getByRole('button', { name: '다시 불러오기' }).click();
	await expect.poll(() => asked).toBe(2);
	await expect(failure).toBeVisible();
	await expect(toast(page)).toHaveCount(0);

	failing = false;
	await failure.getByRole('button', { name: '다시 불러오기' }).click();
	await expect(card(page, 'demo')).toBeVisible();
	expect(asked).toBe(3);
	await expect(failure).toHaveCount(0);

	// 꼴이 맞지 않는 답도 받지 못한 것이다
	await page.unrouteAll({ behavior: 'wait' });
	await page.route('**/decks.json', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"decks":[]}' }));
	await page.reload();
	await expect(failure).toBeVisible();
	await expect(toast(page)).toHaveCount(0);
});

test('덱 목록 화면을 떠난 뒤에 끝난 받기는 실패 알림을 띄우지 않는다', async ({ page }) => {
	// 덱 목록 화면이 한 요청이 끝나고 그 뒤의 마이크로태스크(화면의 처리)까지 돈 횟수를 센다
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
			if (location.pathname === '/decks' && typeof input === 'string' && input.endsWith('/decks.json')) pending.then(mark, mark);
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
	// 머리줄에서 슬라이드 화면에 간다. 문서를 다시 읽지 않는 이동이다
	await page.evaluate(() => Object.assign(window, { __stayed: true }));
	await page.getByRole('link', { name: '슬라이드 보기', exact: true }).click();
	await expect(page).toHaveURL(/\/slides$/);
	await expect(page.getByTestId('deck-list')).toHaveCount(0);
	expect(await page.evaluate(() => Reflect.get(window, '__stayed'))).toBe(true);

	release();
	await expect.poll(settled).toBe(1);
	// 알림을 띄웠다면 그려질 때까지 두 프레임을 넘긴다
	await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
	await expect(toast(page)).toHaveCount(0);
	// 떠난 목록은 다시 묻지 않는다. 옮겨 간 슬라이드 화면은 다른 목록(/slides.json)을 받는다
	expect(asked).toBe(1);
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

test('검색 결과가 없으면 그렇게 적는다', async ({ page }) => {
	await openDecks(page, '/decks', 'demo');
	// 예제 내용의 덱은 demo 와 pages 둘이다
	await expect(page.getByTestId('deck-count')).toHaveText('덱 2개');
	await filter(page).fill('없는 덱');
	const none = page.getByTestId('deck-list-no-match');
	await expect(none.getByText('검색 결과가 없습니다.')).toBeVisible();
	await expect(page.getByTestId('deck-count')).toHaveText('2개 가운데 0개');
	await expect(card(page, 'demo')).toHaveCount(0);
	// 조작부 줄은 그대로다
	await expect(formGroup(page)).toBeVisible();
	await formItem(page, '표로 보기').click();
	await expect(none).toBeVisible();
	await expect(page.getByRole('table')).toHaveCount(0);
	// 필터를 지우면 목록이 돌아오고 초점은 검색 칸에 있다
	await none.getByRole('button', { name: '필터 해제' }).click();
	await expect(row(page, 'demo')).toBeVisible();
	await expect(filter(page)).toHaveValue('');
	await expect(filter(page)).toBeFocused();
	await expect(page).toHaveURL(/\/decks\?view=table$/);
});

test('표로 보기와 필터, 차례가 다른 화면에 다녀와도 남고 주소에 적힌다', async ({ page, context }) => {
	const sidebar = page.getByRole('navigation', { name: '허브' }).getByRole('link', { name: '덱', exact: true });
	await openDecks(page, '/decks', 'demo');
	await formItem(page, '표로 보기').click();
	await page.getByRole('button', { name: '제목', exact: true }).click();
	await filter(page).fill('무늬 작은');
	await expect(page).toHaveURL((url) => url.searchParams.get('q') === '무늬 작은' && url.searchParams.get('sort') === 'title');
	const address = page.url();
	await expect(row(page, 'demo')).toBeVisible();
	await expect(row(page, 'pages')).toHaveCount(0);

	await row(page, 'demo').getByTestId('deck-edit').click();
	await expect(page.locator('[data-deck-editor="demo"]')).toBeVisible();
	await sidebar.click();
	await expect(row(page, 'demo')).toBeVisible();
	await expect(row(page, 'pages')).toHaveCount(0);
	await expect(filter(page)).toHaveValue('무늬 작은');
	await expect.poll(() => new URLSearchParams(new URL(page.url()).search).toString().split('&').sort())
		.toEqual(new URLSearchParams(new URL(address).search).toString().split('&').sort());

	// 목록을 보면서 「덱」을 누르면 필터는 비고 표는 남는다
	await sidebar.click();
	await expect(filter(page)).toHaveValue('');
	await expect(row(page, 'pages')).toBeVisible();
	await expect(page).toHaveURL(/\/decks\?view=table$/);

	// 새 탭의 첫 문서부터 표로 그린다. 주소에 적힌 꼴이 기억한 꼴보다 앞선다
	const html = await (await context.request.get('/decks')).text();
	expect(html).toMatch(/aria-checked="true"[^>]*aria-label="표로 보기"|aria-label="표로 보기"[^>]*aria-checked="true"/);
	const tab = await context.newPage();
	await openDecks(tab, '/decks?view=grid', 'demo');
	await expect(card(tab, 'demo')).toBeVisible();
	await openDecks(tab, '/decks', 'demo');
	await expect(row(tab, 'demo')).toBeVisible();
	await expect(tab).toHaveURL(/\/decks\?view=table$/);
	await formItem(tab, '카드로 보기').click();
	await expect(tab).toHaveURL(/\/decks$/);
	await tab.reload();
	await expect(card(tab, 'demo')).toBeVisible();
	await expect(tab).toHaveURL(/\/decks$/);
});

test('편집기에서 뒤로 돌아오면 목록을 새로 받기 전에도 보던 자리에 있다', async ({ page }) => {
	let back = false;
	let release = (): void => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route('**/decks.json', async (route) => {
		const response = await route.fetch();
		const list = (await response.json()) as { decks: { id: string }[] };
		const demo = list.decks.find((deck) => deck.id === 'demo');
		const again = back;
		if (again) await held;
		const others = Array.from({ length: 30 }, (_, at) => ({ ...demo, id: `copy-${at}`, title: `${again ? '고친' : '처음'} 덱 ${at}` }));
		await route.fulfill({ response, json: { ...list, decks: [...others, demo] } });
	});
	await page.setViewportSize(WIDE);
	await openDecks(page, '/decks', 'demo');
	const scrolled = (): Promise<number> => page.evaluate(() => Math.round(window.scrollY));
	await card(page, 'demo').scrollIntoViewIfNeeded();
	const left = await scrolled();
	expect(left).toBeGreaterThan(900);

	await card(page, 'demo').getByTestId('deck-edit').click();
	await expect(page.locator('[data-deck-editor="demo"]')).toBeVisible();
	back = true;
	await page.goBack();
	await expect(card(page, 'demo')).toBeInViewport();
	expect(await scrolled()).toBe(left);
	await expect(card(page, 'copy-0')).toContainText('처음 덱 0');
	await expect(page.getByTestId('deck-skeleton')).toHaveCount(0);

	// 새로 받은 목록으로 바뀌어도 자리는 그대로다
	release();
	await expect(card(page, 'copy-0')).toContainText('고친 덱 0');
	expect(await scrolled()).toBe(left);
});

test('받을 수 있는 오프라인 파일이 없으면 이유를 말하고, 있으면 노트를 넣거나 빼고 받는다', async ({ page }) => {
	let state = 'checking';
	await page.route('**/decks.json', async (route) => {
		const response = await route.fetch();
		const list = (await response.json()) as { decks: { id: string; bake: object }[] };
		const decks = list.decks.map((deck) => ({ ...deck, bake: { input: 'a', state, different: [] } }));
		await route.fulfill({ response, json: { ...list, decks } });
	});
	const dialog = page.getByRole('dialog', { name: '내보내기' });
	const get = dialog.getByRole('link', { name: '받기', exact: true });
	for (const [next, text] of [
		['checking', '파일을 만들고 검사하는 중입니다.'], ['failed', '검사에 실패해 받을 수 있는 파일이 없습니다.'],
		['empty', '슬라이드가 없어 만든 파일이 없습니다.'], ['placeholder', '비워 둔 칸이 있는 슬라이드도 그대로 들어 있습니다.'], ['ready', '']
	] as const) {
		state = next;
		await openDecks(page, '/decks', 'demo');
		await (await deckMenuItem(page, DEMO_TITLE, '내보내기…', card(page, 'demo'))).click();
		await expect(dialog).toContainText('노트를 뺀 파일을 받습니다.');
		// 읽기 전용인 곳에서는 이름을 바꿀 수 없다
		await expect(dialog.getByTestId('export-name')).toHaveText('demo.html');
		await expect(dialog.getByRole('button', { name: '이름 바꾸기' })).toHaveCount(0);
		await expect(dialog.getByTestId('export-state')).toContainText(text);
		if (next === 'ready' || next === 'placeholder') {
			await expect(get).toHaveAttribute('href', /^\/decks\/demo\/offline\?notes=off&tag=.+&generation=.+$/);
			await expect(get).toHaveAttribute('download', 'demo.html');
			await dialog.getByRole('checkbox', { name: '발표자 노트 포함' }).check();
			await expect(dialog).toContainText('파일을 받은 사람이 노트를 읽을 수 있습니다.');
			await expect(get).toHaveAttribute('href', /^\/decks\/demo\/offline\?tag=.+&generation=.+$/);
			await expect(get).toHaveAttribute('download', 'demo.html');
		} else {
			await expect(get).toHaveCount(0);
			await expect(dialog.getByRole('button', { name: '받기', exact: true })).toBeDisabled();
		}
	}
	await dialog.getByRole('button', { name: '취소' }).click();
	await expect(deckMenu(card(page, 'demo'), DEMO_TITLE)).toBeFocused();
});

test('받는 창에서 HTML·PDF·ZIP을 바로 고르고 PDF 두 방식의 쪽수를 함께 본다', async ({ page }) => {
	let state = 'ready';
	await page.route('**/decks.json', async (route) => {
		const response = await route.fetch();
		const list = (await response.json()) as { decks: { id: string; bake: object }[] };
		await route.fulfill({ response, json: { ...list, decks: list.decks.map((deck) => ({ ...deck, bake: { input: 'a', state, different: [] } })) } });
	});
	const asked: unknown[] = [];
	const answers: ((route: Route) => Promise<void>)[] = [];
	await page.route('**/decks/demo/export', async (route) => {
		asked.push([route.request().method(), route.request().postDataJSON()]);
		await answers.shift()?.(route);
	});
	const dialog = page.getByRole('dialog', { name: '내보내기' });
	const link = dialog.getByRole('link', { name: '받기', exact: true });
	const button = dialog.getByRole('button', { name: '받기', exact: true });
	const pdf = dialog.getByRole('radio', { name: 'PDF', exact: true });
	const html = dialog.getByRole('radio', { name: 'HTML' });
	const notes = dialog.getByRole('checkbox', { name: '발표자 노트 포함' });
	const steps = dialog.getByRole('radio', { name: '멈춤점별 PDF' });
	const name = dialog.getByTestId('export-name');
	const show = async () => (await deckMenuItem(page, DEMO_TITLE, '내보내기…', card(page, 'demo'))).click();
	const plain = async () => {
		await expect(html).toBeChecked();
		await expect(dialog.getByRole('radio')).toHaveCount(3);
		await expect(name).toHaveText('demo.html');
		await expect(notes).not.toBeChecked();
		await expect(dialog.getByRole('combobox', { name: '발표 구성' })).toHaveCount(0);
	};
	await openDecks(page, '/decks', 'demo');
	await show();
	await plain();

	// ZIP 은 HTML 처럼 구워 둔 파일이고 노트를 뺄 수 있다. HTML을 고르면 노트 설정이 남는다
	await dialog.getByRole('radio', { name: 'ZIP' }).check();
	await expect(name).toHaveText('demo.zip');
	await expect(link).toHaveAttribute('href', /offline\?format=zip&notes=off&tag=/);
	await notes.check();
	await expect(link).toHaveAttribute('href', /offline\?format=zip&tag=/);
	await expect(link).toHaveAttribute('download', 'demo.zip');
	await notes.uncheck();
	await expect(link).toHaveAttribute('href', /offline\?format=zip&notes=off&tag=/);
	await html.check();
	await expect(name).toHaveText('demo.html');
	await expect(link).toHaveAttribute('href', /offline\?notes=off&tag=/);

	// PDF 를 고른 채 닫아도 다시 열면 HTML 이다. 닫기 전에 읽던 장면 수는 늦게 와도 다시 연 창의 쪽 수가 되지 않는다
	await dialog.getByRole('button', { name: '취소' }).click();
	const late = Promise.withResolvers<void>();
	const answered = Promise.withResolvers<void>();
	await page.route('**/decks/demo/export?run=', async (route) => {
		const response = await route.fetch();
		const list = await response.json();
		list.slides[0].stops = 99;
		await late.promise;
		await route.fulfill({ response, json: list }).catch(() => {});
		answered.resolve();
	}, { times: 1 });
	const counting = page.waitForRequest('**/decks/demo/export?run=');
	await show();
	await pdf.check();
	await steps.check();
	await counting;
	await dialog.getByRole('button', { name: '취소' }).click();
	await show();
	await plain();
	await pdf.check();
	await steps.check();
	await expect(dialog.locator('#pdf-stop-total')).toHaveText('9쪽');
	late.resolve();
	await answered.promise;
	await page.evaluate(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(done)); }));
	await expect(dialog.locator('#pdf-stop-total')).toHaveText('9쪽');
	await html.check();
	await dialog.getByRole('button', { name: '취소' }).click();
	await show();
	await plain();

	// PDF 는 슬라이드마다 한 쪽이 기본이다. 쪽을 바꾸거나 만드는 동안 단추는 제자리에 있고, 다 받으면 창이 닫힌다
	await pdf.check();
	await expect(name).toHaveText('demo.pdf');
	await expect(notes).toHaveCount(0);
	await expect(dialog.getByRole('radio', { name: '슬라이드별 PDF' })).toBeChecked();
	await expect(steps).not.toBeChecked();
	await expect(dialog.locator('#pdf-stop-total')).toHaveText('9쪽');
	await expect(dialog.locator('#pdf-slide-total')).toHaveText('4쪽');
	for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
		await page.setViewportSize(size);
		// 단추의 크기는 전환을 거쳐 바뀐다. 끝난 뒤에 잰다
		await dialog.evaluate((box) => Promise.all(box.getAnimations({ subtree: true }).map((motion) => motion.finished)));
		const at = await button.boundingBox();
		expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
		await steps.check();
		await expect(steps).toBeChecked();
		await expect(dialog.locator('#pdf-stop-total')).toHaveText('9쪽');
		expect(await button.boundingBox(), String(size.width)).toEqual(at);
		await dialog.getByRole('radio', { name: '슬라이드별 PDF' }).check();
	}
	const before = await button.boundingBox();
	const made = Promise.withResolvers<void>();
	answers.push(async (route) => {
		await made.promise;
		await route.fulfill({ body: '%PDF-1.7', headers: { 'content-type': 'application/octet-stream' } });
	});
	await button.click();
	await expect(dialog).toContainText('파일을 만드는 중입니다.');
	await expect(button).toBeDisabled();
	await expect(pdf).toBeDisabled();
	expect(await button.boundingBox()).toEqual(before);
	const downloading = page.waitForEvent('download');
	made.resolve();
	expect((await downloading).suggestedFilename()).toBe('demo.pdf');
	await expect(dialog).toHaveCount(0);
	await expect(deckMenu(card(page, 'demo'), DEMO_TITLE)).toBeFocused();

	// 허브가 거절하면 까닭을 보이고 창을 열어 둔다. 만드는 중에 닫으면 요청을 끊는다
	await show();
	await pdf.check();
	await steps.check();
	answers.push((route) => route.fulfill({ status: 429, contentType: 'text/plain; charset=utf-8', body: '다른 PDF를 만드는 중입니다.' }));
	await button.click();
	await expect(dialog.getByTestId('export-state')).toHaveText('다른 PDF를 만드는 중입니다.');
	answers.push(() => new Promise(() => {}));
	await button.click();
	await expect(dialog.getByTestId('export-state')).toBeEmpty();
	const cut = page.waitForEvent('requestfailed', (request) => request.url().endsWith('/decks/demo/export'));
	await page.keyboard.press('Escape');
	await cut;
	await expect(dialog).toHaveCount(0);
	expect(asked).toEqual([['slide'], ['stop'], ['stop']].map(([pages]) => ['POST', {
		format: 'pdf', pages, missing: [], selection: { run: '', tag: expect.any(String), generation: expect.any(String) }
	}]));

	// 구운 파일이 없는 덱도 PDF 는 만들어 본다. 슬라이드가 없으면 만들지 않는다
	for (const [next, can] of [['failed', true], ['empty', false]] as const) {
		state = next;
		await openDecks(page, '/decks', 'demo');
		await show();
		await expect(button).toBeDisabled();
		await pdf.check();
		await expect(button).toBeEnabled({ enabled: can });
	}
});

test('두 덱에서 PDF 누락이 바뀌어도 각 덱의 예전 쪽수와 확인값은 다시 쓰지 않는다', async ({ page }) => {
	const refresh = Promise.withResolvers<void>();
	await page.route('**/events', async (route) => {
		await refresh.promise;
		await route.fulfill({ contentType: 'text/event-stream', body: 'retry: 60000\nevent: decks\ndata: {"revision":"new"}\n\n' }).catch(() => {});
	});
	const requests: unknown[] = [];
	const dialog = page.getByRole('dialog', { name: '내보내기' });
	const modes = dialog.getByRole('radiogroup', { name: 'PDF 출력 방식' });
	const warning = dialog.locator('[data-component-warning]');
	const open = async (id: string, title: string) => {
		await (await deckMenuItem(page, title, '내보내기…', card(page, id))).click();
		await dialog.getByRole('radio', { name: 'PDF', exact: true }).check();
		await expect(warning).toHaveCount(0);
	};
	await openDecks(page, '/decks', 'demo');
	for (const [id, title, number, scene] of [['demo', DEMO_TITLE, 2, 'sample-card'], ['pages', '세포 자동자를 알린 세 편의 글', 3, 'pie-chart']] as const) {
		await page.route('**/decks/' + id + '/export', (route) => {
			requests.push(route.request().postDataJSON().missing);
			return route.fulfill({ status: 409, json: { missing: [{ segment: id, number, scene }] } });
		});
		await open(id, title);
		await expect(modes).toContainText(/\d+쪽/);
		if (id === 'demo') await expect(dialog.locator('#pdf-stop-total')).toHaveText('9쪽');
		await dialog.getByRole('button', { name: '받기', exact: true }).click();
		await expect(warning).toContainText(number + '번 · ' + scene);
		await expect(modes).not.toContainText(/\d+쪽/);
		await dialog.getByRole('button', { name: '취소' }).click();
	}
	await open('demo', DEMO_TITLE);
	await expect.soft(modes).not.toContainText(/\d+쪽/);
	const steps = dialog.getByRole('radio', { name: '멈춤점별 PDF' });
	await steps.check();
	await expect(modes).not.toContainText(/\d+쪽/);
	await dialog.getByRole('button', { name: '받기', exact: true }).click();
	await expect(warning).toContainText('2번 · sample-card');
	await expect(warning).not.toContainText('pie-chart');
	expect(requests).toEqual([[], [], []]);
	refresh.resolve();
	await expect(dialog.locator('#pdf-stop-total')).toHaveText('9쪽');
	await dialog.getByRole('radio', { name: '슬라이드별 PDF' }).check();
	await expect(dialog.locator('#pdf-slide-total')).toHaveText('4쪽');
	await expect(warning).toHaveCount(0);
});

test('PDF 누락이 목록과 다르면 두 출력 방식 모두 예전 쪽수를 감추고 새 목록에서 다시 센다', async ({ page }) => {
	const refresh = Promise.withResolvers<void>();
	let current = false;
	const missing = [{ segment: 'second', number: 2, scene: 'sample-card' }];
	const moved = [{ ...missing[0], number: 3 }];
	await page.route('**/decks.json', async (route) => {
		const response = await route.fetch();
		const list = await response.json();
		list.revision = current ? 'new' : 'old';
		const demo = list.decks.find((deck: { id: string }) => deck.id === 'demo');
		Object.assign(demo, current ? { missing: moved, tag: '"' + '0'.repeat(64) + '"' } : { segmentCount: 1 });
		await route.fulfill({ response, json: list });
	});
	await page.route('**/events', async (route) => {
		await refresh.promise;
		await route.fulfill({
			contentType: 'text/event-stream',
			body: 'retry: 60000\nevent: decks\ndata: {"revision":"new"}\n\n'
		}).catch(() => {});
	});
	await page.route('**/decks/demo/export?run=', async route => {
		const response = await route.fetch();
		const list = await response.json();
		if (!current) list.slides = [{ ...list.slides[0], stops: 1 }];
		await route.fulfill({ response, json: list });
	});
	await page.route('**/decks/demo/export', (route) => route.fulfill({ status: 409, json: { missing } }));
	await openDecks(page, '/decks', 'demo');
	await (await deckMenuItem(page, DEMO_TITLE, '내보내기…', card(page, 'demo'))).click();
	const dialog = page.getByRole('dialog', { name: '내보내기' });
	await dialog.getByRole('radio', { name: 'PDF', exact: true }).check();
	const steps = dialog.getByRole('radio', { name: '멈춤점별 PDF' });
	const modes = dialog.getByRole('radiogroup', { name: 'PDF 출력 방식' });
	await expect(dialog.locator('#pdf-slide-total')).toHaveText('1쪽');
	await steps.check();
	await expect(dialog.locator('#pdf-stop-total')).toHaveText('1쪽');
	await dialog.getByRole('button', { name: '받기', exact: true }).click();
	await expect(dialog.locator('[data-component-warning]')).toContainText('2번 · sample-card');
	await expect(modes).not.toContainText(/\d+쪽/);
	await dialog.getByRole('radio', { name: '슬라이드별 PDF' }).check();
	await expect(modes).not.toContainText(/\d+쪽/);
	await steps.check();
	await expect(modes).not.toContainText('1쪽');
	// 다시 받는 사이에 장을 옮겼다. 새 목록이 먼저 와도 뒤늦은 409가 그 목록의 쪽수를 숨기면 안 된다.
	await page.route('**/decks/demo/export', async (route) => {
		expect(route.request().postDataJSON().missing).toEqual(missing);
		current = true;
		refresh.resolve();
		await expect(dialog.locator('[data-component-warning]')).toContainText('3번 · sample-card');
		await route.fulfill({ status: 409, json: { missing: moved } });
	});
	await dialog.getByRole('button', { name: '받기', exact: true }).click();
	await expect(dialog.locator('#pdf-stop-total')).toHaveText('9쪽');
	await dialog.getByRole('radio', { name: '슬라이드별 PDF' }).check();
	await expect(dialog.locator('#pdf-slide-total')).toHaveText('4쪽');
	await expect(dialog.locator('[data-component-warning]')).toContainText('3번 · sample-card');
});

for (const [screen, viewport] of [['데스크톱', { width: 1440, height: 900 }], ['휴대폰', { width: 390, height: 844 }]] as const) {
	test(`오프라인 파일을 기다리던 창은 파일이 준비돼도 단추가 제자리에 있다(${screen})`, async ({ page }) => {
		await page.setViewportSize(viewport);
		let state = 'checking';
		const list = (await (await page.request.get('/decks.json')).json()) as { decks: { id: string; bake: object }[] };
		await page.route('**/decks.json', (route) =>
			route.fulfill({ json: { ...list, decks: list.decks.map((deck) => ({ ...deck, bake: { input: 'a', state, different: [] } })) } }));
		const built = Promise.withResolvers<void>();
		await page.route('**/events', async (route) => {
			await built.promise;
			await route.fulfill({
				headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' },
				body: `retry: 60000\nevent: build\ndata: ${JSON.stringify({ ok: true, generation: 'ffffffffffffffff', themeErrors: [] })}\n\n`
			}).catch(() => {});
		});
		await openDecks(page, '/decks', 'demo');
		await (await deckMenuItem(page, DEMO_TITLE, '내보내기…', card(page, 'demo'))).click();
		const dialog = page.getByRole('dialog', { name: '내보내기' });
		await expect(dialog.getByTestId('export-state')).toContainText('파일을 만들고 검사하는 중입니다.');
		await dialog.evaluate((box) => Promise.all(box.getAnimations().map((motion) => motion.finished)));
		const before = await dialog.getByRole('button', { name: '받기', exact: true }).boundingBox();
		state = 'ready';
		built.resolve();
		const get = dialog.getByRole('link', { name: '받기', exact: true });
		await expect(get).toBeVisible();
		await expect(dialog.getByTestId('export-state')).toHaveText('파일이 준비됐습니다.');
		expect(await get.boundingBox()).toEqual(before);
		// 창보다 낮은 화면에서도 창 안을 밀어 단추에 닿는다.
		await page.setViewportSize({ width: 390, height: 200 });
		// WebKit은 창의 자리를 먼저 옮기고 화면 높이에 맞춘 창의 높이(dvh)는 조금 뒤에 적용한다. 그 전에는 단추가 아직 보여 밀지 않고 지나간다
		await expect(dialog).toBeInViewport({ ratio: 1 });
		await get.scrollIntoViewIfNeeded();
		await expect(get).toBeInViewport({ ratio: 1 });
	});
}

test('제목이 길어도 두 줄까지 다 보여 앞부분이 같은 두 덱을 가려낸다', async ({ page }) => {
	const titles = ['세포 자동자로 배우는 단순한 규칙과 복잡한 무늬: 봄 학기 첫 시간', '세포 자동자로 배우는 단순한 규칙과 복잡한 무늬: 가을 학기 첫 시간'];
	await page.route('**/decks.json', async (route) => {
		const response = await route.fetch();
		const list = (await response.json()) as { decks: { id: string }[] };
		const demo = list.decks.find((deck) => deck.id === 'demo');
		await route.fulfill({ response, json: { ...list, decks: [demo, ...titles.map((title, at) => ({ ...demo, id: `lecture-${at}`, title }))] } });
	});
	await page.setViewportSize(WIDE);
	await openDecks(page, '/decks', 'demo');
	for (const form of ['카드로 보기', '표로 보기'] as const) {
		await formItem(page, form).click();
		for (const title of titles) {
			const link = page.getByRole('link', { name: title, exact: true });
			await expect(link).toBeVisible();
			const hidden = await link.evaluate((el) => ({ wide: el.scrollWidth - el.clientWidth, tall: el.scrollHeight - el.clientHeight }));
			expect(hidden, `${form}에서 가려진 ${title}`).toEqual({ wide: 0, tall: 0 });
		}
	}
	// 제목이 한 줄인 카드와 두 줄인 카드가 나란히 서도 단추의 높이는 같다
	await formItem(page, '카드로 보기').click();
	const tops = await page.getByTestId('deck-present').evaluateAll((links) => links.map((link) => link.getBoundingClientRect().top));
	expect(tops).toHaveLength(3);
	expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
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
			['제목', card(page, 'demo').getByTestId('deck-edit')]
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
		// 제목과 동작만 남아 옆으로 밀지 않아도 발표를 누를 수 있다
		await expect(page.getByRole('columnheader')).toHaveText(['제목', '동작']);
		const sideways = () => page.locator('[data-slot="table-container"]').evaluate((el) => el.scrollWidth - el.clientWidth);
		expect(await sideways()).toBe(0);
		await expect(row(page, 'demo').getByTestId('deck-present')).toBeInViewport({ ratio: 1 });
		await expect(row(page, 'demo').getByTestId('deck-edited')).toBeVisible();
		// 태블릿과 좁은 창에서도 옆으로 밀지 않는다
		for (const width of [700, 960]) {
			await page.setViewportSize({ width, height: NARROW.height });
			await expect.poll(sideways, `${width}px`).toBe(0);
			await expect(row(page, 'demo').getByTestId('deck-present')).toBeInViewport({ ratio: 1 });
		}
	} finally {
		await context.close();
	}
});

test('손가락 화면에서 누르는 자리는 모두 44px 이상이다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: NARROW, hasTouch: true, isMobile: true });
	/** 가운데에서 위아래와 양옆으로 그 요소가 눌리는 데까지의 크기(px) */
	const small = (page: Page) => page.evaluate(() => [...document.querySelectorAll('a, button, input')].flatMap((el) => {
		const box = el.getBoundingClientRect();
		const [cx, cy] = [box.x + box.width / 2, box.y + box.height / 2];
		const hit = (x: number, y: number) => el.contains(document.elementFromPoint(x, y));
		if (box.width <= 1 || el.closest('[inert], [aria-hidden="true"]') || !hit(cx, cy)) return [];
		const reach = (dx: number, dy: number) => {
			let far = 0;
			while (far < 200 && hit(cx + dx * (far + 0.5), cy + dy * (far + 0.5))) far += 0.5;
			return far;
		};
		const size = [reach(-1, 0) + reach(1, 0), reach(0, -1) + reach(0, 1)];
		// 반 px 씩 더듬어 재므로 끝에서 1px 까지 모자랄 수 있다
		return size.some((px) => px < 43) ? [`${el.getAttribute('aria-label') ?? el.textContent?.trim()} ${size.join('×')}`] : [];
	}));
	try {
		const page = await context.newPage();
		await openDecks(page, '/decks', 'demo');
		expect(await small(page), '카드').toEqual([]);
		await formItem(page, '표로 보기').tap();
		await expect(row(page, 'demo')).toBeVisible();
		expect(await small(page), '표').toEqual([]);
		await filter(page).fill('없는 덱');
		await expect(page.getByTestId('deck-list-no-match')).toBeVisible();
		expect(await small(page), '결과 없음').toEqual([]);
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
			await editedAt(root, 'demo', 2);
			await editedAt(root, 'pages', 4);
			await editedAt(root, 'quarterly-review', 1);
			await editedAt(root, 'warned-deck', 3);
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

	test('최근에 고친 덱부터 놓고, 표는 머리를 눌러 차례를 바꾼다. 차례는 주소에 남는다', async ({ page }) => {
		const recent = ['pages', 'warned-deck', 'demo', 'quarterly-review', 'broken-deck'];
		await openDecks(page, `${site.hub.url}/decks`, 'demo');
		expect(await order(page, 'deck-card')).toEqual(recent);
		await expect(card(page, 'pages').getByTestId('deck-edited')).toHaveAttribute('title', '2026년 1월 4일 09:00에 수정');

		await formItem(page, '표로 보기').click();
		const head = (name: string) => page.getByRole('columnheader', { name });
		await expect(head('마지막 수정')).toHaveAttribute('aria-sort', 'descending');
		expect(await order(page, 'deck-row')).toEqual(recent);

		await head('id').getByRole('button').click();
		await expect(head('id')).toHaveAttribute('aria-sort', 'ascending');
		await expect(head('마지막 수정')).not.toHaveAttribute('aria-sort');
		await expect(page).toHaveURL(/[?&]sort=id/);
		expect(await order(page, 'deck-row')).toEqual(['demo', 'pages', 'quarterly-review', 'warned-deck', 'broken-deck']);
		await page.reload();
		await expect(head('id')).toHaveAttribute('aria-sort', 'ascending');

		// 키보드로도 바꾸고, 세 번째에는 최근에 고친 차례로 돌아온다
		await head('id').getByRole('button').press('Enter');
		await expect(page).toHaveURL(/[?&]sort=-id/);
		expect(await order(page, 'deck-row')).toEqual(['warned-deck', 'quarterly-review', 'pages', 'demo', 'broken-deck']);
		await head('id').getByRole('button').press('Enter');
		await expect(page).not.toHaveURL(/sort=/);
		expect(await order(page, 'deck-row')).toEqual(recent);
	});

	test('목록이 뒤처졌으면 PDF를 찍기 전에 실제 누락을 알리고 한 번 더 눌러야 받는다', async ({ page }) => {
		test.setTimeout(90_000);
		// 덱 원문과 태그가 같고 컴포넌트만 사라졌다. 목록은 아직 장면이 있던 때의 답이다.
		await page.route('**/decks.json', async (route) => {
			const response = await route.fetch();
			const list = await response.json();
			for (const deck of list.decks) if (deck.id === 'warned-deck') {
				delete deck.missing;
				deck.warnings = [];
			}
			await route.fulfill({ response, json: list });
		});
		await openDecks(page, `${site.hub.url}/decks`, 'warned-deck');
		const dialog = page.getByRole('dialog', { name: '내보내기' });
		const warning = dialog.locator('[data-component-warning]');
		const get = dialog.getByRole('button', { name: '받기', exact: true });
		const show = async (reopened = false) => {
			await (await deckMenuItem(page, '경고가 붙은 덱', '내보내기…', card(page, 'warned-deck'))).click();
			await dialog.getByRole('radio', { name: 'PDF', exact: true }).check();
			await expect(warning).toHaveCount(0);
			if (reopened) await expect(dialog.getByRole('radiogroup', { name: 'PDF 출력 방식' })).not.toContainText(/\d+쪽/);
			const reply = page.waitForResponse((r) => r.url().endsWith('/decks/warned-deck/export'));
			await get.click();
			expect((await reply).status()).toBe(409);
			await expect(warning).toContainText('1번 · no-such-scene');
			await expect(get).toBeEnabled();
		};
		const files: string[] = [];
		page.on('download', (file) => files.push(file.suggestedFilename()));
		await show();
		await dialog.getByRole('button', { name: '취소' }).click();
		await show(true);
		expect(files).toEqual([]);
		const downloading = page.waitForEvent('download');
		await get.click();
		expect(await (await downloading).failure()).toBeNull();
		expect(files).toEqual(['warned-deck.pdf']);
		await expect(dialog).toHaveCount(0);
	});

	test('읽지 못한 덱은 그 카드(표에서는 그 줄)만 오류로 보이고 나머지는 보인다', async ({ page }) => {
		await openDecks(page, `${site.hub.url}/decks`, 'demo');
		const broken = card(page, 'broken-deck');
		await expect(broken).toContainText('덱을 불러오지 못했습니다.');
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
			await expect(card(page, id).getByRole('link', { name: title, exact: true })).toBeVisible();
			await expect(card(page, id)).not.toContainText('덱을 불러오지 못했습니다.');
		}
		await expect(card(page, 'quarterly-review')).toContainText('슬라이드 0장');
		// 경고가 있는 덱은 경고 수와 규칙 이름, 글을 보인다
		const warned = card(page, 'warned-deck');
		await expect(warned.getByTestId('deck-warning-count')).toHaveText('경고 1');
		await expect(warned.getByTestId('deck-issue')).toContainText('unknown-scene');
		await expect(warned).toContainText('16:10');
		await expect(warned.getByTestId('deck-issue')).toContainText('1번');
		await warned.getByRole('button', { name: '경고가 붙은 덱 메뉴' }).click();
		await page.getByRole('menuitem', { name: '내보내기…' }).click();
		const dialog = page.getByRole('dialog', { name: '내보내기' });
		await dialog.getByRole('radio', { name: 'PDF', exact: true }).check();
		await expect(dialog.getByRole('radio', { name: 'PDF', exact: true })).toBeChecked();
		await expect(dialog).toContainText('1번 · no-such-scene');
		await expect(dialog.getByRole('button', { name: '받기', exact: true })).toBeEnabled();
		await dialog.getByRole('button', { name: '취소' }).click();

		await formItem(page, '표로 보기').click();
		const brokenRow = row(page, 'broken-deck');
		await expect(brokenRow).toContainText('덱을 불러오지 못했습니다.');
		await expect(brokenRow.getByTestId('deck-issue')).toContainText('deck-shape');
		await expect(brokenRow.getByRole('link')).toHaveCount(0);
		await expect(row(page, 'demo').getByRole('link', { name: DEMO_TITLE, exact: true })).toBeVisible();
		await expect(row(page, 'warned-deck').getByTestId('deck-warning-count')).toHaveText('경고 1');
		await expect(row(page, 'quarterly-review')).not.toContainText('덱을 불러오지 못했습니다.');
	});

	test('덱 카드가 첫 정지 자리의 PNG 를 무대 틀에 맞게 보인다', async ({ page }) => {
		test.setTimeout(90_000);
		await page.setViewportSize(WIDE);
		const path = '/decks/demo/thumbnails/0';
		const response = page.waitForResponse((r) => new URL(r.url()).pathname === path, { timeout: WAIT });
		await openDecks(page, `${site.hub.url}/decks`, 'demo');
		const png = await response;
		expect(png.status()).toBe(200);
		expect(await png.headerValue('content-type')).toMatch(/^image\/png/);
		const state = pictureState(page, 'demo');
		await expect(state).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
		const image = imageOf(page, 'demo');
		await expect(image).toHaveAttribute('loading', 'lazy');
		await expect(image).toBeVisible();
		expect(await image.evaluate((el: HTMLImageElement) => el.naturalWidth / el.naturalHeight)).toBeCloseTo(16 / 9, 2);
		expect(await image.boundingBox()).toEqual(await state.boundingBox());
		await expect(page.locator('iframe')).toHaveCount(0);
	});

	test('16:10 그림은 비율을 유지하며 무대 틀 가운데에 놓는다', async ({ page }) => {
		await page.setViewportSize(WIDE);
		await page.route('**/decks/warned-deck/thumbnails/0*', async (route) => {
			await route.fulfill({ contentType: 'image/png', body: await sharp(demoPng).resize(1280, 800).png().toBuffer() });
		});
		await openDecks(page, `${site.hub.url}/decks`, 'warned-deck');
		await expect(pictureState(page, 'warned-deck')).toHaveAttribute('data-picture', 'drawn');
		const image = imageOf(page, 'warned-deck');
		await expect(image).toHaveCSS('object-fit', 'contain');
		await expect(image).toHaveCSS('object-position', '50% 50%');
		expect(await image.evaluate((el: HTMLImageElement) => el.naturalWidth / el.naturalHeight)).toBe(1.6);
		expect(await image.boundingBox()).toEqual(await pictureState(page, 'warned-deck').boundingBox());
	});

	test('구간이 없는 덱과 읽지 못한 덱의 그림은 청하지 않는다', async ({ page }) => {
		const asked = pictureRequests(page);
		await page.route('**/thumbnails/0*', (route) => route.fulfill({ path: demoPng }));
		await page.setViewportSize(WIDE);
		await openDecks(page, `${site.hub.url}/decks`, 'quarterly-review');
		const empty = pictureState(page, 'quarterly-review');
		await expect(empty).toHaveAttribute('data-picture', 'no-segments');
		await expect(empty).toHaveText('슬라이드가 없습니다');
		// 같은 화면의 다른 카드는 그린다
		await expect(pictureState(page, 'demo')).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
		await expect(imageOf(page, 'quarterly-review')).toHaveCount(0);
		expect(asked).toContain('/decks/demo/thumbnails/0');
		expect(asked).not.toContain('/decks/quarterly-review/thumbnails/0');
		expect(asked).not.toContain('/decks/broken-deck/thumbnails/0');
		// 빈 덱은 발표할 화면이 없어 제목과 편집만 링크다
		const blank = card(page, 'quarterly-review');
		await expect(blank.getByRole('link')).toHaveCount(2);
		for (const link of ['deck-edit', 'deck-edit-button']) await expect(blank.getByTestId(link)).toHaveAttribute('href', '/decks/quarterly-review/edit');
		await expect(blank.getByTestId('deck-present')).toBeDisabled();
		await expect(blank.getByText('슬라이드가 없습니다')).toHaveCount(1);
	});

	test('카드의 그림은 초점과 키 입력을 받지 않는다', async ({ page }) => {
		await page.route('**/thumbnails/0*', (route) => route.fulfill({ path: demoPng }));
		await openDecks(page, `${site.hub.url}/decks`, 'demo');
		await expect(pictureState(page, 'demo')).toHaveAttribute('data-picture', 'drawn');
		const image = imageOf(page, 'demo');
		await expect(image).toHaveAttribute('alt', '');
		await expect(image).toHaveCSS('pointer-events', 'none');
		await expect(page.locator('iframe')).toHaveCount(0);
		await filter(page).focus();
		await image.evaluate((el: HTMLElement) => el.focus());
		await expect(filter(page)).toBeFocused();
		await page.keyboard.type('de');
		await expect(filter(page)).toHaveValue('de');
		await expect(pictureState(page, 'demo')).toHaveAttribute('data-picture', 'drawn');
		for (let step = 0; step < 30; step += 1) {
			await page.keyboard.press('Tab');
			expect(await page.evaluate(() => document.activeElement?.closest('[data-deck-picture]') == null)).toBe(true);
		}
	});
});

test.describe('스크롤이 필요한 긴 목록', () => {
	let site: Site;
	test.beforeAll(async () => {
		test.setTimeout(120_000);
		site = await openSite(async (root) => {
			for (let n = 1; n <= 24; n++) {
				const id = `deck-${String(n).padStart(2, '0')}`;
				await copyDemo(root, id, `무늬 ${n}`);
				await editedAt(root, id, 30 - n);
			}
			for (const id of ['demo', 'pages']) await editedAt(root, id, 1);
		});
	});
	test.afterAll(async () => {
		await site?.close();
	});

	test.beforeEach(async ({ page }) => {
		await page.setViewportSize(WIDE);
		await page.route('**/thumbnails/0*', (route) => route.fulfill({ path: demoPng }));
	});

	test('스크롤로 보인 그림부터 청하고, 다시 돌아온 카드의 그림은 지킨다', async ({ page }) => {
		const asked = pictureRequests(page);
		await openDecks(page, `${site.hub.url}/decks`, 'deck-01');
		const drawn = (id: string) => expect(pictureState(page, id)).toHaveAttribute('data-picture', 'drawn');
		await drawn('deck-01');
		expect(asked).not.toContain('/decks/deck-24/thumbnails/0');
		await expect(imageOf(page, 'deck-24')).toHaveCount(0);
		await picture(page, 'deck-14').scrollIntoViewIfNeeded();
		await drawn('deck-14');
		await picture(page, 'deck-24').scrollIntoViewIfNeeded();
		await drawn('deck-24');
		await picture(page, 'deck-01').scrollIntoViewIfNeeded();
		await drawn('deck-01');
		expect(asked.filter((p) => p === '/decks/deck-01/thumbnails/0')).toHaveLength(1);
		expect(asked.some((p) => p.endsWith('/card'))).toBe(false);
		await expect(page.locator('iframe')).toHaveCount(0);
	});

	test('표로 열고 거르는 동안 그림을 청하지 않고, 카드로 바꿔야 그림을 받는다', async ({ page }) => {
		const asked = pictureRequests(page);
		await openDecks(page, `${site.hub.url}/decks?view=table`, 'deck-01');
		await filter(page).fill('deck-1');
		await expect(page.getByTestId('deck-row')).toHaveCount(10);
		expect(asked).toEqual([]);
		await formItem(page, '카드로 보기').click();
		await expect(pictureState(page, 'deck-10')).toHaveAttribute('data-picture', 'drawn');
		await expect(page.getByTestId('deck-card')).toHaveCount(10);
		await filter(page).fill('deck-19');
		await expect(pictureState(page, 'deck-19')).toHaveAttribute('data-picture', 'drawn');
		await expect(imageOf(page, 'deck-10')).toHaveCount(0);
		await formItem(page, '표로 보기').click();
		await expect(row(page, 'deck-19')).toBeVisible();
		await expect(page.locator('[data-deck-picture], iframe')).toHaveCount(0);
		const before = asked.length;
		await filter(page).fill('');
		await expect(row(page, 'deck-01')).toBeVisible();
		expect(asked).toHaveLength(before);
	});

	test('그림을 받지 못한 카드는 그 카드만 알리고 나머지 카드는 그린다', async ({ page }) => {
		await page.route('**/decks/deck-02/thumbnails/0*', (route) =>
			route.fulfill({ status: 503, contentType: 'text/plain; charset=utf-8', body: '아직 성공한 세대가 없어 발표 화면을 낼 수 없다.' })
		);
		await page.setViewportSize(WIDE);
		await openDecks(page, `${site.hub.url}/decks`, 'deck-01');
		const failed = pictureState(page, 'deck-02');
		await expect(failed).toHaveAttribute('data-picture', 'failed', { timeout: WAIT });
		await expect(failed).toHaveText('미리보기를 만들지 못했습니다.');
		// 읽지 못한 덱의 카드처럼 아이콘과 글이 함께 선다
		await expect(failed.locator('svg')).toHaveCount(1);
		await expect(failed.locator('svg')).toBeVisible();
		for (const id of ['deck-01', 'deck-03']) {
			await expect(pictureState(page, id)).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
		}
		// 그 카드에서만 알린다. 알림 띄우기나 다른 카드의 글은 없다
		await expect(page.getByText('미리보기를 만들지 못했습니다.')).toHaveCount(1);
		await expect(toast(page)).toHaveCount(0);
		// 못 그린 카드도 발표 링크는 그대로다
		await expectDeckLinks(card(page, 'deck-02'), 'deck-02');
	});

	test('같은 세대에서 덱의 입력이 바뀌면 그림을 다시 청하고 늦은 앞 응답을 버린다', async ({ page }) => {
		const first = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const late = Promise.withResolvers<void>();
		let calls = 0;
		await page.route('**/decks/deck-01/thumbnails/0*', async (route) => {
			calls += 1;
			if (calls === 1) {
				first.resolve();
				await release.promise;
				await route.fulfill({ status: 503, body: '' });
				late.resolve();
			} else await route.fulfill({ path: demoPng });
		});
		try {
			await openDecks(page, `${site.hub.url}/decks`, 'deck-01');
			await first.promise;
			await card(page, 'deck-01').getByTestId('deck-edit').focus();
			await copyDemo(site.root, 'deck-01', '새 제목');
			await expect(pictureState(page, 'deck-01')).toHaveAttribute('data-picture', 'drawn');
		} finally {
			release.resolve();
		}
		await late.promise;
		await expect(card(page, 'deck-01').getByTestId('deck-edit')).toBeFocused();
		await expect(pictureState(page, 'deck-01')).toHaveAttribute('data-picture', 'drawn');
		expect(calls).toBe(2);
	});

	test('고친 덱이 맨 앞으로 옮겨 가도 그 제목의 초점이 남는다', async ({ page }) => {
		await openDecks(page, `${site.hub.url}/decks`, 'deck-06');
		const title = card(page, 'deck-06').getByTestId('deck-edit');
		await title.focus();
		await copyDemo(site.root, 'deck-06', '고친 제목');
		await expect(title).toHaveText('고친 제목');
		expect((await order(page, 'deck-card'))[0]).toBe('deck-06');
		await expect(title).toBeFocused();
	});
});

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
		await expect(page.getByRole('button', { name: '새 덱' })).toBeDisabled();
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
			await expect(item, id).toContainText('덱을 불러오지 못했습니다.');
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
		await expect(row(page, 'demo').getByRole('link', { name: DEMO_TITLE, exact: true })).toBeVisible();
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

		// 덱은 같은 세대에서도 바로 보인다. 뒤에 장면을 고치면 세대 알림도 따라온다.
		await putDeck(site.root, 'added-later', emptyDeck('added-later', '나중에 더한 덱'));
		await expect(pictureState(page, 'added-later')).toHaveAttribute('data-picture', 'no-segments', { timeout: WAIT });
		await expect(list).toHaveAttribute('data-generation', first);
		const scene = join(site.root, 'scenes', 'sample-card', 'Scene.svelte');
		const original = await readFile(scene, 'utf8');
		await writeFile(scene, `${original}\n<!-- 첫째 고침 -->\n`);
		// 앞에서 이미 뜬 덱은 새 세대의 증거가 아니다. 레이아웃이 새로 읽힌 때까지 기다린다.
		await expect(list).not.toHaveAttribute('data-generation', first, { timeout: WAIT });
		await expect(card(page, 'added-later')).toBeVisible();
		const second = (await list.getAttribute('data-generation')) ?? '';
		await expect(card(page, 'demo')).toBeVisible();
		expect(await skeletons()).toEqual([]);

		// 앞 목록이 있는 채로 조용히 다시 받기가 실패하면 앞 목록을 그대로 두고 알림만 띄운다
		failing = true;
		await writeFile(scene, `${original}\n<!-- 둘째 고침 -->\n`);
		await expect(toast(page)).toHaveCount(1, { timeout: WAIT });
		await expect(toast(page)).toContainText('덱 목록을 불러오지 못했습니다.');
		await expect(list).not.toHaveAttribute('data-generation', second);
		await expect(card(page, 'added-later')).toBeVisible();
		await expect(card(page, 'demo')).toBeVisible();
		await expect(page.getByTestId('deck-list-failure')).toHaveCount(0);
		expect(await skeletons()).toEqual([]);

		// 머리줄에서 슬라이드 화면에 간다. 덱 화면의 다시 불러오기는 거기서 할 일이 없어 알림이 걷힌다
		await page.getByRole('link', { name: '슬라이드 보기', exact: true }).click();
		await expect(page).toHaveURL(/\/slides$/);
		await expect(page.getByTestId('deck-list')).toHaveCount(0);
		await expect(toast(page)).toHaveCount(0);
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

		// 슬라이드 화면으로 가는 이동의 페이지 데이터는 맨 끝에 놓아 줄 때까지 붙잡아 그 이동이 끝나지 않게 한다. 덱 화면의 레이아웃 다시 읽기는
		// 하나씩 붙잡아 둔다. 거르개를 치고 나면 붙잡지 않는다
		const stuck: { request: Request; release(): void }[] = [];
		const held: (() => void)[] = [];
		let holding = true;
		await page.route('**/__data.json*', async (route) => {
			const request = route.request();
			if (new URL(request.url()).pathname.startsWith('/slides/')) await new Promise<void>((release) => stuck.push({ request, release }));
			else if (holding) await new Promise<void>((resolve) => held.push(resolve));
			await route.continue();
		});
		// 링크는 자판으로 누른다. 포인터를 올리면 SvelteKit 이 페이지 데이터를 미리 읽어 두고 뒤의 이동들이 그 요청 하나를 함께 써서,
		// 새 이동이 시작됐는지를 요청의 수로 알 수 없다
		const scenes = page.getByRole('link', { name: '슬라이드 보기', exact: true });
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

	test('새 세대가 와도 바뀐 입력을 쓰는 카드만 다시 청한다', async ({ page }) => {
		test.setTimeout(150_000);
		await page.setViewportSize(WIDE);
		const asked = pictureRequests(page);
		await page.route('**/thumbnails/0*', (route) => route.fulfill({ path: demoPng }));
		// 알림 연결은 목록 화면의 것 하나다
		const streams: string[] = [];
		page.on('request', (request) => {
			if (new URL(request.url()).pathname === '/events') streams.push(request.frame() === page.mainFrame() ? 'list' : 'player');
		});
		await openDecks(page, `${site.hub.url}/decks`, 'demo');
		const list = page.getByTestId('deck-list');
		await expect(pictureState(page, 'demo')).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
		const first = (await list.getAttribute('data-generation')) ?? '';
		expect(first).not.toBe('');
		const src = await imageOf(page, 'demo').getAttribute('src');
		expect(src).toMatch(/\?input=[a-f0-9]{64}$/);

		const scene = join(site.root, 'scenes', 'sample-card', 'Scene.svelte');
		await writeFile(scene, `${await readFile(scene, 'utf8')}\n<!-- 카드 고침 -->\n`);
		await expect(list).not.toHaveAttribute('data-generation', first, { timeout: WAIT });
		expect(await imageOf(page, 'demo').getAttribute('src')).toBe(src);
		expect(asked.filter((path) => path === '/decks/demo/thumbnails/0')).toHaveLength(1);
		const file = join(site.root, 'decks/demo/deck.json');
		const text = await readFile(file, 'utf8');
		await writeFile(file, text.replace('격자의 칸 하나', '격자의 첫 칸'));
		await expect.poll(() => imageOf(page, 'demo').getAttribute('src'), { timeout: WAIT }).not.toBe(src);
		await expect(pictureState(page, 'demo')).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
		expect(asked.filter((path) => path === '/decks/demo/thumbnails/0')).toHaveLength(2);
		expect(asked.filter((path) => path === '/decks/pages/thumbnails/0')).toHaveLength(1);
		expect(streams).toEqual(['list']);
	});
});
