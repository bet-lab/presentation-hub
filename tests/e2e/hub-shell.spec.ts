import { expect, test, type Locator, type Page } from '@playwright/test';
import { BASELINE_PLATFORM, BASELINE_SHOTS } from '../helpers/baseline.ts';
import { assetGrid, editorPictures, firstEditorScene } from '../helpers/hub-editing.ts';
import { hydrated, hydratedNarrow } from '../helpers/hub-screen.ts';
import { button, DECK, detail, loaded, tabKey, tabTo, tile, TITLE } from '../helpers/library-e2e.ts';
import { sceneSite } from '../helpers/scene-site.ts';
import { firstGrid, PAPER, row, stage } from '../helpers/theme-e2e.ts';

// 허브 틀(사이드바, 머리줄, 명령 팔레트, 단축키 표, 어두운 모드 단추, 실패 알림). 공유 서버의 덱·편집기·슬라이드·참고·애셋·테마 화면을 연다.
// 이 시험은 내용을 고치지 않는다. 사이드바 너비는 쿠키에, 고른 밝기는 localStorage 에 남으므로 시험마다 새 브라우저 문맥을 쓴다.

const WIDE = { width: 1440, height: 900 };
const NARROW = { width: 390, height: 844 };

const palette = (page: Page): Locator => page.getByRole('dialog', { name: '명령 팔레트' });
const table = (page: Page): Locator => page.getByRole('dialog', { name: '단축키' });
const handle = (page: Page): Locator => page.getByRole('separator', { name: '사이드바 너비' });
const sidebarBox = (page: Page): Locator => page.locator('[data-slot="sidebar-container"]');

/** 페이지를 열고 하이드레이션이 끝날 때까지 기다린다 */
async function open(page: Page, path: string): Promise<void> {
	await page.goto(path);
	await hydrated(page);
}

/** 좁은 화면에서 페이지를 열고 하이드레이션이 끝날 때까지 기다린다 */
async function openNarrow(page: Page, path: string): Promise<void> {
	await page.goto(path);
	await hydratedNarrow(page);
}

/** 문서가 가로로 넘치지 않는다 */
async function expectNoHorizontalOverflow(page: Page): Promise<void> {
	const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
	expect(overflow).toBeLessThanOrEqual(0);
}

/**
 * 합성한 keydown 하나를 보낸다. 받은 쪽이 기본 동작을 막았으면(단축키로 들었으면) false 다.
 * 한글 입력 상태는 브라우저 자동화로 켤 수 없어 key·code·isComposing 을 그 상태의 값으로 적어 보낸다
 */
type KeyInit = { key: string; code: string; shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean; isComposing?: boolean };
const dispatchKey = (page: Page, init: KeyInit): Promise<boolean> =>
	page.evaluate((o) => document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...o })), init);

/** 창의 keydown 을 적는다. 틀의 단축키 처리 뒤에 돌아, 그 누름을 틀이 막았는지(들었는지) 남긴다 */
async function recordKeys(page: Page): Promise<() => Promise<{ key: string; prevented: boolean }[]>> {
	await page.evaluate(() => {
		const seen: { key: string; prevented: boolean }[] = [];
		Object.assign(window, { __keys: seen });
		window.addEventListener('keydown', (event) => seen.push({ key: event.key, prevented: event.defaultPrevented }));
	});
	return () =>
		page.evaluate(() => {
			const value: unknown = Reflect.get(window, '__keys');
			return Array.isArray(value) ? value.splice(0) : [];
		});
}

/** 덱 목록 화면에서 그림 자리가 화면에 보이는 카드의 상태(data-picture). 위에 붙은 조작부 줄에 가린 부분은 보이지 않는 것으로 친다 */
const visiblePictures = (page: Page): Promise<string[]> =>
	page.evaluate(() => {
		const top = document.querySelector('[data-testid="deck-toolbar"]')?.getBoundingClientRect().bottom ?? 0;
		return [...document.querySelectorAll('[data-deck-picture] [data-picture]')]
			.filter((el) => {
				const r = el.getBoundingClientRect();
				return r.bottom > top && r.top < window.innerHeight;
			})
			.map((el) => el.getAttribute('data-picture') ?? '');
	});

/** 슬라이드 화면에서 창 안에 보이는 그림의 상태를 겹치지 않게 모은다 */
const visibleSlides = (page: Page): Promise<string[]> =>
	page.locator('[data-slide] [data-picture]').evaluateAll((all) => [...new Set(all
		.filter((el) => {
			const rect = el.getBoundingClientRect();
			const row = el.closest('ul')?.getBoundingClientRect();
			return rect.top < window.innerHeight && rect.bottom > 0 && rect.right > (row?.left ?? 0) && rect.left < (row?.right ?? window.innerWidth);
		})
		.map((el) => el.getAttribute('data-picture') ?? ''))]);

for (const screen of ['decks', 'slides', 'library', 'themes', 'decks/demo/edit', 'assets'] as const) {
	const image = screen === 'decks/demo/edit' ? 'editor' : screen;
	test(`허브 화면 기준 이미지 /${screen} · 1440 밝게·어둡게, 1100, 1920`, async ({ browser, baseURL }, info) => {
		test.setTimeout(180_000);
		for (const shot of BASELINE_SHOTS) {
			await test.step(`${image}-${shot.name}`, async () => {
				const context = await browser.newContext({ baseURL, viewport: shot.viewport, colorScheme: shot.colorScheme });
				try {
					const page = await context.newPage();
					// 파일을 내려받은 때에 따라 「3일 전」과 카드의 차례가 달라지지 않게 두 덱의 때를 정해 준다. 슬라이드 화면은 날짜를 적으므로 해까지 적는 지난 날로 둔다
					if (screen === 'decks' || screen === 'slides') await page.route(`**/${screen}.json`, async (route) => {
						const response = await route.fetch();
						const list = await response.json();
						// 덱마다 시각을 새로 읽으면 그 사이 1ms 가 넘어갔을 때 뒤의 덱이 더 새것이 되어 앞으로 온다
						const edited = screen === 'slides' ? Date.UTC(2025, 5, 2, 3) : Date.now() - 3 * 86_400_000;
						for (const deck of list.decks) deck.edited = edited;
						await route.fulfill({ response, json: list });
					});
					await open(page, `/${screen}`);
					await expect(page.locator('html')).toHaveClass(shot.colorScheme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
					if (screen === 'decks') {
						// 예제 내용의 덱은 demo 와 pages 둘이다. 두 카드가 그렸고, 보이는 카드 가운데 그리는 중인 것이 없다
						for (const deck of ['demo', 'pages']) {
							await expect(page.locator(`[data-deck-picture="${deck}"] [data-picture]`)).toHaveAttribute('data-picture', 'drawn', { timeout: 45_000 });
						}
						await expect.poll(() => visiblePictures(page)).not.toContain('drawing');
					} else if (screen === 'slides') {
						// 화면 밖의 그림은 청하지 않으므로, 보이는 그림이 모두 그려진 뒤에 찍는다
						await expect(page.locator('[data-slide]')).not.toHaveCount(0);
						await expect.poll(() => visibleSlides(page), { timeout: 45_000 }).toEqual(['drawn']);
					} else if (screen === 'themes') {
						await firstGrid(page);
					} else if (screen === 'decks/demo/edit') {
						await firstEditorScene(page);
						await editorPictures(page);
					} else if (screen === 'assets') {
						await assetGrid(page);
					} else {
						await expect(tile(page, DECK)).toContainText(TITLE);
						await expect(detail(page)).toHaveCount(0);
						await expect(page.getByRole('article', { name: /차트에서 먼저/ })).toBeVisible();
						await loaded(page.getByRole('group', { name: '참고 목록' }).locator('img'), 6);
					}
					// 허브 문서와 플레이어 문서의 글꼴이 모두 준비됐다
					for (const frame of page.frames()) await frame.evaluate(() => document.fonts.ready.then(() => undefined));
					// 기준 이미지는 그 이미지를 만든 플랫폼에서만 견준다. 다른 플랫폼에서는 글꼴과 래스터가 달라 이 단언만 건너뛴다
					if (BASELINE_PLATFORM[info.project.name] !== process.platform) return;
					await expect(page).toHaveScreenshot(`${image}-${shot.name}.png`, { animations: 'disabled', caret: 'hide', maxDiffPixelRatio: 0.001 });
				} finally {
					await context.close();
				}
			});
		}
	});
}

test('탭과 홈 화면의 아이콘을 받고, 사이드바의 표시가 탭 아이콘과 같은 파일이다', async ({ page }) => {
	await open(page, '/decks');
	const links = await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').evaluateAll((all) =>
		all.map((link) => (link instanceof HTMLLinkElement ? link.href : ''))
	);
	expect(links.map((href) => new URL(href).pathname)).toEqual(['/favicon-32.png', '/favicon.svg', '/apple-touch-icon.png']);
	for (const [index, type] of ['image/png', 'image/svg+xml', 'image/png'].entries()) {
		const answer = await page.request.get(links[index] ?? '');
		expect(answer.status()).toBe(200);
		expect(answer.headers()['content-type']).toBe(type);
	}
	const widths = await page.evaluate(
		(all) => Promise.all(all.map(async (src) => {
			const image = new Image();
			image.src = src;
			await image.decode();
			return image.naturalWidth;
		})),
		[links[0] ?? '', links[2] ?? '']
	);
	expect(widths).toEqual([32, 180]);
	const mark = page.locator('[data-shell-item="brand"] img');
	await expect(mark).toHaveJSProperty('src', links[1]);
	expect(await mark.evaluate((img) => (img instanceof HTMLImageElement ? img.naturalWidth : 0))).toBeGreaterThan(0);
});

test('발표 화면과 발표자 보기의 탭 아이콘이 허브의 탭 아이콘과 같은 그림이다', async ({ page }) => {
	const svg = (await (await page.request.get('/favicon.svg')).text()).trim();
	for (const path of ['/decks/demo/present', '/decks/demo/presenter']) {
		await page.goto(path);
		const href = await page.locator('link[rel="icon"]').getAttribute('href');
		expect(href, path).toBe(`data:image/svg+xml,${encodeURIComponent(svg)}`);
	}
});

test('390px 폭에서 가로로 넘치지 않고 사이드바가 시트로 바뀐다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: NARROW });
	try {
		const page = await context.newPage();
		for (const path of ['/decks', '/slides', '/library', '/themes', '/decks/demo/edit', '/assets']) {
			// 좁은 화면에서는 붙박이 사이드바가 없다
			await openNarrow(page, path);
			if (path === '/library') {
				await expect(tile(page, DECK)).toBeVisible();
				await expectNoHorizontalOverflow(page);
				await tile(page, DECK).click();
				const panel = page.getByRole('complementary', { name: TITLE });
				await expect(panel).toBeFocused();
				await expectNoHorizontalOverflow(page);
				await button(panel, '닫기').click();
				await expect(tile(page, DECK)).toBeFocused();
			} else if (path === '/decks/demo/edit') {
				await firstEditorScene(page);
				// 작은 폭에서는 목록이 무대와 속성 아래에 있다. 보일 때 받는 그림까지 확인한다.
				await page.locator('[data-stop="8"]').scrollIntoViewIfNeeded();
				await editorPictures(page);
			} else if (path === '/assets') {
				await assetGrid(page);
				await expectNoHorizontalOverflow(page);
				await button(page, '규칙 90의 반복무늬').click();
				const panel = page.getByRole('region', { name: /규칙 90의 반복무늬/ });
				await expect(panel).toBeVisible();
				await loaded(panel.getByRole('img'));
			} else if (path === '/themes') {
				for (const view of ['격자', '나란히']) {
					await button(page, view).click();
					await loaded(row(page, PAPER).locator('[data-stop] img'), view === '격자' ? 2 : 1);
					await expectNoHorizontalOverflow(page);
					await row(page, PAPER).locator('[data-expand]').click();
					await expect(stage(page)).toBeVisible();
					await page.locator('[data-table] summary').click();
					await expect(page.locator('[data-table] table')).toBeVisible();
					await expectNoHorizontalOverflow(page);
					await page.locator('#close-stage').click();
					await expect(stage(page)).toHaveCount(0);
				}
			}
			await expectNoHorizontalOverflow(page);
		}
		await openNarrow(page, '/decks');
		await page.getByRole('button', { name: '사이드바 펴기' }).click();
		const sheet = page.getByRole('dialog', { name: '사이드바' });
		await expect(sheet).toBeVisible();
		await expect(sheet.getByRole('button', { name: '찾기' })).toBeVisible();
		await expectNoHorizontalOverflow(page);
		const box = await sheet.boundingBox();
		expect(box?.width ?? Infinity).toBeLessThanOrEqual(NARROW.width);
		// 시트에서 페이지로 가면 시트가 닫힌다
		await sheet.getByRole('link', { name: '덱', exact: true }).click();
		await page.getByRole('link', { name: '슬라이드 보기', exact: true }).click();
		await expect(page).toHaveURL(/\/slides$/);
		await expect(sheet).toHaveCount(0);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('슬라이드');
		await expectNoHorizontalOverflow(page);
	} finally {
		await context.close();
	}
});

test('키보드만으로 사이드바 → 페이지 → 동작 → 대화창 열고 Esc → 초점이 연 요소로 돌아온다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: WIDE });
	try {
		const page = await context.newPage();
		await open(page, '/decks');
		const scenes = page.getByRole('link', { name: '슬라이드 보기', exact: true });
		await tabTo(page, scenes);
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(/\/slides$/);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('슬라이드');
		await expect(scenes).toHaveAttribute('aria-current', 'page');

		const find = page.locator('[data-slot="sidebar"]').getByRole('button', { name: '찾기' });
		await tabTo(page, find);
		await page.keyboard.press('Enter');
		await expect(palette(page)).toBeVisible();
		await expect(page.getByPlaceholder('동작, 테마, 페이지, 덱, 참고 찾기')).toBeFocused();
		await page.keyboard.press('Escape');
		await expect(palette(page)).toHaveCount(0);
		await expect(find).toBeFocused();

		// 덱 화면의 주요 동작. 사이드바에서 덱 화면으로 가서, Tab 차례가 검색 칸 → 목록 링크 → 최근 삭제한 덱 → 보기 방식 → 첫 카드의 제목 링크다
		const decks = page.locator('[data-slot="sidebar"]').getByRole('link', { name: '덱' });
		await tabTo(page, decks, 40, true);
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(/\/decks$/);
		await expect(page.locator('[data-deck-picture="demo"] [data-picture]')).toHaveAttribute('data-picture', 'drawn', { timeout: 45_000 });

		const filter = page.getByRole('searchbox', { name: '덱 검색' });
		const views = page.getByRole('navigation', { name: '덱 보기 방식' });
		await tabTo(page, filter);
		await expect(filter).toBeFocused();
		await page.keyboard.type('무늬');
		await expect(page).toHaveURL(/\/decks\?q=/);
		await expect(page.getByTestId('deck-count')).toHaveText('2개 가운데 1개');

		for (const name of ['덱 보기', '슬라이드 보기', '최종본']) {
			await page.keyboard.press(tabKey(page));
			await expect(views.getByRole('link', { name, exact: true })).toBeFocused();
		}
		const form = (name: string): Locator => page.getByRole('group', { name: '보기 방식' }).getByRole('radio', { name });
		await page.keyboard.press(tabKey(page));
		await expect(page.getByRole('button', { name: '최근 삭제한 덱', exact: true })).toBeFocused();
		await page.keyboard.press(tabKey(page));
		await expect(form('카드로 보기')).toBeFocused();
		await page.keyboard.press('ArrowRight');
		await expect(form('표로 보기')).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(/[?&]view=table/);
		await expect(page.locator('[data-testid="deck-row"][data-deck-id="demo"]')).toBeVisible();
		await page.keyboard.press('ArrowLeft');
		await expect(form('카드로 보기')).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(page).not.toHaveURL(/[?&]view=/);

		// 그림은 초점을 받지 않는다. 꼴 바꾸기 다음은 카드의 제목 링크다
		await expect(page.locator('iframe')).toHaveCount(0);
		const card = page.locator('[data-testid="deck-card"][data-deck-id="demo"]');
		const title = card.getByTestId('deck-edit');
		const present = card.getByTestId('deck-present');
		await page.keyboard.press(tabKey(page));
		await expect(title).toBeFocused();
		await page.keyboard.press(tabKey(page));
		// 읽기 전용 목록에서는 복제는 건너뛰고 내보내기부터 고른다.
		await expect(card.getByRole('button', { name: / 내보내기$/ })).toBeFocused();
		await page.keyboard.press(tabKey(page));
		await expect(card.locator('[data-deck-menu]')).toBeFocused();
		await page.keyboard.press(tabKey(page));
		await expect(card.getByTestId('deck-edit-button')).toBeFocused();
		await page.keyboard.press(tabKey(page));
		await expect(present).toBeFocused();
		const opened = context.waitForEvent('page');
		await page.keyboard.press('Enter');
		const presenter = await opened;
		// 경로만 견준다. 발표 문서는 뜨자마자 제 자리를 해시에 적는다
		await presenter.waitForURL((url) => url.pathname === '/decks/demo/present');
		await expect(presenter.getByRole('heading', { name: '작은 규칙이 무늬가 되기까지' })).toBeVisible();
		await presenter.close();
		await expect(page).toHaveURL(/\/decks\?q=/);
		await expect(present).toBeFocused();
		await page.keyboard.press(tabKey(page, true));
		await page.keyboard.press(tabKey(page, true));
		await page.keyboard.press(tabKey(page, true));
		await expect(card.getByRole('button', { name: / 내보내기$/ })).toBeFocused();
		await page.keyboard.press(tabKey(page, true));
		await expect(title).toBeFocused();
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL((url) => url.pathname === '/decks/demo/edit');
		await firstEditorScene(page);
		expect(context.pages()).toHaveLength(1);
	} finally {
		await context.close();
	}
});

test('편집기의 도구 줄이 작업 공간 메뉴를 가리지 않는다', async ({ page }) => {
	await open(page, '/decks/pages/edit');
	await page.getByTestId('workspace-menu').click();
	// 눌러 보기만 한다. 줄의 가운데를 다른 요소가 덮고 있으면 실패한다
	await page.getByTestId('workspace-menu-live').click({ trial: true });
	await page.getByRole('menuitem', { name: '새 실험', exact: true }).click({ trial: true });
});

test('한글 입력 상태에서도 ?, ⌘K, ⌘B 를 듣는다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: WIDE });
	try {
		const page = await context.newPage();
		await open(page, '/decks');

		// 글자를 짓는 중(isComposing)의 ? 는 듣지 않는다
		expect(await dispatchKey(page, { key: '?', code: 'Slash', shiftKey: true, isComposing: true })).toBe(true);
		expect(await dispatchKey(page, { key: 'Process', code: 'Slash', shiftKey: true })).toBe(true);
		await expect(table(page)).toHaveCount(0);

		// 한글 자판에서도 Shift+/ 의 글자는 ? 다
		expect(await dispatchKey(page, { key: '?', code: 'Slash', shiftKey: true })).toBe(false);
		await expect(table(page)).toBeVisible();
		await expect(table(page).getByTestId('shortcut-row')).toHaveCount(3);
		await page.keyboard.press('Escape');
		await expect(table(page)).toHaveCount(0);

		// 한글 자판에서 K 자리의 글자는 ㅏ 다. 글자 키는 물리 자리(code)로 듣는다
		for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
			expect(await dispatchKey(page, { key: 'ㅏ', code: 'KeyK', ...modifier })).toBe(false);
			await expect(palette(page)).toBeVisible();
			await page.keyboard.press('Escape');
			await expect(palette(page)).toHaveCount(0);
		}

		// B 자리의 글자는 ㅠ 다. 접히고 다시 펴진다
		const state = page.locator('[data-slot="sidebar"][data-state]');
		await expect(state).toHaveAttribute('data-state', 'expanded');
		for (const modifier of [{ metaKey: true }, { ctrlKey: true }]) {
			expect(await dispatchKey(page, { key: 'ㅠ', code: 'KeyB', ...modifier })).toBe(false);
			await expect(state).toHaveAttribute('data-state', 'collapsed');
			expect(await dispatchKey(page, { key: 'ㅠ', code: 'KeyB', ...modifier })).toBe(false);
			await expect(state).toHaveAttribute('data-state', 'expanded');
		}

		// 영문 b 는 한 번 눌러 한 번만 바뀐다(두 번 바뀌어 제자리로 오지 않는다)
		await state.evaluate((el) => {
			const seen: string[] = [];
			new MutationObserver(() => seen.push(el.getAttribute('data-state') ?? '')).observe(el, { attributeFilter: ['data-state'] });
			Object.assign(window, { __flips: seen });
		});
		await page.keyboard.press('ControlOrMeta+b');
		await expect(state).toHaveAttribute('data-state', 'collapsed');
		await page.keyboard.press('ControlOrMeta+b');
		await expect(state).toHaveAttribute('data-state', 'expanded');
		expect(await page.evaluate(() => Reflect.get(window, '__flips'))).toEqual(['collapsed', 'expanded']);
	} finally {
		await context.close();
	}
});

test('사이드바의 단추에서 ⌘B 로 접고 펴도 초점은 같은 일을 하는 단추에 남는다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: WIDE });
	try {
		const page = await context.newPage();
		await open(page, '/decks');
		const state = page.locator('[data-slot="sidebar"][data-state]');
		const find = page.locator('[data-slot="sidebar"]').getByRole('button', { name: '찾기' });
		await find.focus();
		await page.keyboard.press('ControlOrMeta+b');
		await expect(state).toHaveAttribute('data-state', 'collapsed');
		await expect(find).toBeFocused();
		await page.keyboard.press('ControlOrMeta+b');
		await expect(state).toHaveAttribute('data-state', 'expanded');
		await expect(find).toBeFocused();
	} finally {
		await context.close();
	}
});

test('장면 화면의 무대를 누른 뒤에도 틀의 단축키가 듣는다', async ({ browser }) => {
	test.setTimeout(120_000);
	const site = await sceneSite();
	const context = await browser.newContext({ baseURL: site.hub.url, viewport: WIDE });
	try {
		const page = await context.newPage();
		await open(page, `${site.url}/scenes`);
		const stage = page.getByTestId('scene-player');
		await expect(stage).toHaveAttribute('data-mounted', 'big-number');
		const box = await stage.boundingBox();
		if (box === null) throw new Error('무대의 자리를 읽지 못했다');
		await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
		// 누른 자리의 초점은 허브 문서에 남는다(플레이어 문서로 들어가지 않는다)
		expect(await page.evaluate(() => document.activeElement?.tagName ?? null)).not.toBe('IFRAME');
		await page.keyboard.press('Shift+Slash');
		await expect(table(page)).toBeVisible();
	} finally {
		await context.close();
		await site.close();
	}
});

test('⌘K·Ctrl+K 로 명령 팔레트를 열어 페이지와 덱으로 간다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: WIDE });
	try {
		const page = await context.newPage();
		await open(page, '/decks');

		await page.keyboard.press('Meta+k');
		await expect(palette(page)).toBeVisible();
		// 고를 목록에는 한국어 이름이 있다
		await expect(palette(page).getByRole('listbox', { name: '동작, 테마, 페이지, 덱, 참고', exact: true })).toBeVisible();
		await expect(palette(page).getByText('페이지', { exact: true })).toBeVisible();
		await expect(palette(page).getByText('최근 덱', { exact: true })).toBeVisible();
		// 치기 전에는 최근 덱이 맨 앞이고 그것이 골라져 있다
		await expect(palette(page).getByRole('option').first()).toHaveAccessibleName(/^덱 편집/);
		await expect(palette(page).getByRole('option').first()).toHaveAttribute('aria-selected', 'true');
		// 대화창은 그려진 뒤에 찾는 칸으로 초점을 옮긴다. 초점이 오기 전에 친 글자는 칸에 들어가지 않는다
		const search = page.getByPlaceholder('동작, 테마, 페이지, 덱, 참고 찾기');
		await expect(search).toBeFocused();
		await page.keyboard.type('슬라이드');
		await expect(palette(page).getByRole('option', { name: '슬라이드', exact: true })).toHaveAttribute('aria-selected', 'true');
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(/\/slides$/);
		await expect(palette(page)).toHaveCount(0);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('슬라이드');

		await page.keyboard.press('Control+k');
		await expect(palette(page)).toBeVisible();
		const deck = palette(page).getByRole('option', { name: /작은 규칙이 만드는 무늬/ });
		await expect(deck).toBeVisible();
		await expect(search).toBeFocused();
		await page.keyboard.type('작은 규칙');
		await expect(deck).toHaveAttribute('aria-selected', 'true');
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL((url) => url.pathname === '/decks/demo/edit');
		await expect(palette(page)).toHaveCount(0);
		await firstEditorScene(page);
		expect(context.pages()).toHaveLength(1);

		await page.keyboard.press('ControlOrMeta+k');
		await expect(search).toBeFocused();
		await page.keyboard.type('테마');
		await expect(palette(page).getByRole('option', { name: '테마', exact: true })).toHaveAttribute('aria-selected', 'true');
		await page.keyboard.press('Enter');
		await expect(page).toHaveURL(/\/themes$/);
		await expect(palette(page)).toHaveCount(0);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('테마');
		await expect(row(page, PAPER)).toBeVisible();
	} finally {
		await context.close();
	}
});

test('화면을 여는 데 0.3초가 넘게 걸리면 머리줄 아래에 진행 선이 서고, 열리면 걷힌다', async ({ page }) => {
	let release = () => {};
	const held = new Promise<void>((done) => { release = done; });
	// 미리 받아 두는 것도 함께 붙잡는다. 이동은 그 응답을 기다린다
	await page.route('**/slides/__data.json**', async (route) => {
		await held;
		await route.continue();
	});
	await open(page, '/decks');
	const line = page.getByTestId('opening-line');
	const told = page.getByRole('status').filter({ hasText: '화면을 여는 중입니다.' });
	await page.getByRole('link', { name: '슬라이드 보기', exact: true }).click();
	await expect(line).toBeVisible();
	await expect(told).toHaveCount(1);
	await expect(page).toHaveURL(/\/decks$/);
	const [bar, header] = await Promise.all([line.boundingBox(), page.locator('header').first().boundingBox()]);
	if (!bar || !header) throw new Error('진행 선의 자리를 재지 못했습니다.');
	expect(Math.round(bar.y + bar.height)).toBe(Math.round(header.y + header.height));
	expect(Math.round(bar.width)).toBe(Math.round(header.width));

	release();
	await expect(page).toHaveURL(/\/slides$/);
	await expect(line).toHaveCount(0);
	await expect(told).toHaveCount(0);
});

test('사이드바 너비를 끌어 200–420px 로 바꾸고 다시 읽어도 남는다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: WIDE });
	try {
		const page = await context.newPage();
		await open(page, '/decks');
		const width = (): Promise<number> => sidebarBox(page).evaluate((el) => Math.round(el.getBoundingClientRect().width));

		/** 손잡이를 잡아 dx 만큼 끈다 */
		const drag = async (dx: number): Promise<void> => {
			const box = await handle(page).boundingBox();
			if (box === null) throw new Error('손잡이의 자리를 얻지 못했다');
			const x = box.x + box.width / 2;
			const y = box.y + box.height / 2;
			await page.mouse.move(x, y);
			await page.mouse.down();
			await page.mouse.move(x + dx, y, { steps: 8 });
			await page.mouse.up();
		};

		await expect(handle(page)).toHaveAttribute('aria-valuemin', '200');
		await expect(handle(page)).toHaveAttribute('aria-valuemax', '420');
		const start = Number(await handle(page).getAttribute('aria-valuenow'));
		await expect.poll(width).toBe(start);

		// 범위 밖으로 끌면 끝에서 멈춘다
		await drag(600);
		await expect(handle(page)).toHaveAttribute('aria-valuenow', '420');
		await expect.poll(width).toBe(420);
		await drag(-600);
		await expect(handle(page)).toHaveAttribute('aria-valuenow', '200');
		await expect.poll(width).toBe(200);
		await drag(100);
		await expect(handle(page)).toHaveAttribute('aria-valuenow', '300');
		await expect.poll(width).toBe(300);

		// 다시 읽으면 서버가 쿠키를 읽어 첫 그림부터 그 너비다
		const html = await (await page.request.get('/decks')).text();
		expect(html).toContain('--sidebar-width: 300px');
		await open(page, '/decks');
		await expect(handle(page)).toHaveAttribute('aria-valuenow', '300');
		await expect.poll(width).toBe(300);

		// 키보드로도 바꾼다
		await handle(page).focus();
		await page.keyboard.press('ArrowRight');
		await expect(handle(page)).toHaveAttribute('aria-valuenow', '316');
		await page.keyboard.press('ArrowLeft');
		await page.keyboard.press('ArrowLeft');
		await expect(handle(page)).toHaveAttribute('aria-valuenow', '284');
		await page.keyboard.press('End');
		await expect(handle(page)).toHaveAttribute('aria-valuenow', '420');
		await page.keyboard.press('Home');
		await expect(handle(page)).toHaveAttribute('aria-valuenow', '200');
		await expect.poll(width).toBe(200);
		await open(page, '/slides');
		await expect(handle(page)).toHaveAttribute('aria-valuenow', '200');
	} finally {
		await context.close();
	}
});

test('어두운 모드 단추가 고른 값을 기억한다', async ({ browser, baseURL }) => {
	for (const colorScheme of ['light', 'dark'] as const) {
		const context = await browser.newContext({ baseURL, viewport: WIDE, colorScheme });
		try {
			const page = await context.newPage();
			// 밝기마다 문서가 지금 가진 --popover 값. 두 밝기의 값은 서로 달라야 대화창의 바탕으로 밝기를 가릴 수 있다
			const popover: Partial<Record<'light' | 'dark', string>> = {};
			await open(page, '/decks');
			const html = page.locator('html');
			// 처음에는 OS 설정을 따른다
			await expect(html).toHaveClass(colorScheme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);

			for (const [label, mode] of [
				['어둡게', 'dark'],
				['밝게', 'light']
			] as const) {
				const button = page.locator('[data-slot="sidebar"]').getByRole('button', { name: label, exact: true });
				// OS 가 이미 그 밝기면 반대 단추부터 눌러 둔다
				if (!(await button.isVisible())) {
					await page
						.locator('[data-slot="sidebar"]')
						.getByRole('button', { name: label === '어둡게' ? '밝게' : '어둡게', exact: true })
						.click();
				}
				await button.click();
				await expect(html).toHaveClass(mode === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);

				// 다시 읽어도 고른 값이다
				await open(page, '/slides');
				await expect(html).toHaveClass(mode === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);
				await expect(page.locator('[data-slot="sidebar"]').getByRole('button', { name: mode === 'dark' ? '밝게' : '어둡게', exact: true })).toBeVisible();

				// 옮겨 붙은 대화창에도 그 밝기가 걸린다
				await page.keyboard.press('Shift+Slash');
				await expect(table(page)).toBeVisible();
				const seen = await table(page).evaluate((el) => {
					const token = getComputedStyle(document.documentElement).getPropertyValue('--popover').trim();
					const probe = document.createElement('div');
					probe.style.backgroundColor = token;
					document.body.append(probe);
					const want = getComputedStyle(probe).backgroundColor;
					probe.remove();
					return { token, portaled: el.closest('[data-slot="sidebar-wrapper"]') === null, background: getComputedStyle(el).backgroundColor === want };
				});
				expect(seen.token, `${colorScheme} 의 OS 에서 ${label} 의 --popover`).not.toBe('');
				expect({ portaled: seen.portaled, background: seen.background }, `${colorScheme} 의 OS 에서 ${label}`).toEqual({ portaled: true, background: true });
				popover[mode] = seen.token;
				await page.keyboard.press('Escape');
				await expect(table(page)).toHaveCount(0);
			}
			expect(popover.light).not.toBe(popover.dark);
		} finally {
			await context.close();
		}
	}
});

test('실패 토스트는 오른쪽 아래에 남고 다시 하기를 준다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: WIDE });
	try {
		const page = await context.newPage();
		await page.clock.install();
		// 알림 연결을 끝내면 화면이 그 사실을 알린다
		let ended = true;
		await page.route('**/events', async (route) => {
			if (ended) await route.fulfill({ status: 204 });
			else await route.continue();
		});
		await open(page, '/decks');
		const toast = page.locator('[data-sonner-toast]');
		await expect(toast).toHaveCount(1);
		await expect(toast).toContainText('파일 변경이 이 화면에 자동으로 반영되지 않습니다.');

		// 사용자가 닫기 전에는 시간이 지나도 남는다
		await page.clock.fastForward('10:00');
		await expect(toast).toHaveCount(1);
		await expect(toast).toBeVisible();

		const box = await toast.boundingBox();
		if (box === null) throw new Error('알림의 자리를 얻지 못했다');
		expect(box.x + box.width).toBeGreaterThan(WIDE.width - 64);
		expect(box.x).toBeGreaterThan(WIDE.width / 2);
		expect(box.y + box.height).toBeGreaterThan(WIDE.height - 64);

		ended = false;
		await toast.getByRole('button', { name: '새로고침' }).click();
		await expect(toast).toHaveCount(0);
		await hydrated(page);
		await expect(toast).toHaveCount(0);
	} finally {
		await context.close();
	}
});

test('명령 팔레트는 덱 목록을 받는 동안과 받지 못했을 때 그렇다고 하고, 열어 둔 채 다시 받는다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: WIDE });
	try {
		const page = await context.newPage();
		const held = Promise.withResolvers<void>();
		let asked = 0;
		await page.route('**/decks.json', async (route) => {
			asked += 1;
			if (asked > 1) return route.continue();
			await held.promise;
			await route.fulfill({ status: 500, body: 'no' });
		});
		// 덱 목록 화면은 열릴 때 덱 목록을 스스로 받으므로, 팔레트만 덱 목록을 받는 요청 화면에서 본다
		await open(page, '/requests');
		await page.keyboard.press('ControlOrMeta+k');
		const search = page.getByPlaceholder('동작, 테마, 페이지, 덱, 참고 찾기');
		await expect(search).toBeFocused();
		await page.keyboard.type('작은 규칙');
		const waiting = palette(page).getByRole('option', { name: '덱 목록을 불러오는 중입니다.' });
		await expect(waiting).toBeVisible();
		await expect(palette(page).getByText('찾는 것이 없습니다.')).toHaveCount(0);

		held.resolve();
		const failed = palette(page).getByRole('option', { name: /^덱 목록을 불러오지 못했습니다\./ });
		await expect(failed).toHaveAttribute('aria-selected', 'true');
		await expect(page.locator('[data-sonner-toast]')).toHaveCount(0);
		await page.keyboard.press('Enter');
		await expect(palette(page).getByRole('option', { name: /작은 규칙이 만드는 무늬/ })).toHaveAttribute('aria-selected', 'true');
		await expect(failed).toHaveCount(0);
		await expect(waiting).toHaveCount(0);
		await expect(search).toBeFocused();
		expect(asked).toBe(2);

		await search.fill('없는 말 xyz');
		await expect(palette(page).getByText('찾는 것이 없습니다.')).toBeVisible();
	} finally {
		await context.close();
	}
});

test('겹친 덱 목록 요청은 나중에 시작한 것의 결과만 쓴다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: WIDE });
	try {
		const page = await context.newPage();
		// 덱 목록 요청이 끝나고 그 뒤의 마이크로태스크(팔레트의 처리와 화면 갱신)까지 돈 횟수를 센다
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
			if (asked === 1) {
				// 먼저 시작한 요청은 늦게, 실패로 끝난다
				await held;
				await route.fulfill({ status: 500, body: 'no' });
			} else {
				await route.continue();
			}
		});
		const settled = (): Promise<unknown> => page.evaluate(() => Reflect.apply(Reflect.get(window, '__settled'), window, []));
		// 덱 목록 화면은 열릴 때 덱 목록을 스스로 받으므로, 팔레트만 덱 목록을 받는 요청 화면에서 본다
		await open(page, '/requests');

		await page.keyboard.press('ControlOrMeta+k');
		await expect(palette(page)).toBeVisible();
		await expect.poll(() => asked).toBe(1);
		await page.keyboard.press('Escape');
		await expect(palette(page)).toHaveCount(0);
		await page.keyboard.press('ControlOrMeta+k');
		await expect(palette(page).getByRole('option', { name: /작은 규칙이 만드는 무늬/ })).toBeVisible();
		await expect.poll(settled).toBe(1);

		release();
		await expect.poll(settled).toBe(2);
		await expect(palette(page).getByText('덱 목록을 불러오지 못했습니다.')).toHaveCount(0);
		await expect(palette(page).getByRole('option', { name: /작은 규칙이 만드는 무늬/ })).toBeVisible();
	} finally {
		await context.close();
	}
});

test('사이드바와 명령 팔레트 안에서 누른 ? 는 단축키 표를 열지 않는다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: WIDE });
	try {
		const page = await context.newPage();
		await open(page, '/decks');
		const keys = await recordKeys(page);

		// 사이드바 안의 링크에 초점이 있을 때
		await page.locator('[data-slot="sidebar"]').getByRole('link', { name: '덱', exact: true }).focus();
		await page.keyboard.press('Shift+Slash');
		expect(await keys()).toEqual([
			{ key: 'Shift', prevented: false },
			{ key: '?', prevented: false }
		]);
		await expect(table(page)).toHaveCount(0);

		// 명령 팔레트의 찾는 칸에서는 글자가 된다
		await page.keyboard.press('ControlOrMeta+k');
		await expect(palette(page)).toBeVisible();
		await keys();
		await page.keyboard.press('Shift+Slash');
		expect((await keys()).filter((k) => k.key === '?')).toEqual([{ key: '?', prevented: false }]);
		await expect(page.getByPlaceholder('동작, 테마, 페이지, 덱, 참고 찾기')).toHaveValue('?');
		await expect(table(page)).toHaveCount(0);
		await page.keyboard.press('Escape');
		await expect(palette(page)).toHaveCount(0);

		// 본문에서 누르면 연다(위 둘이 이 누름을 막은 것이 아님을 보인다)
		await page.locator('main').last().click({ position: { x: 4, y: 4 } });
		await page.keyboard.press('Shift+Slash');
		await expect(table(page)).toBeVisible();
	} finally {
		await context.close();
	}
});

test('Esc 는 맨 위의 층 하나만 닫는다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: NARROW });
	try {
		const page = await context.newPage();
		await openNarrow(page, '/decks');
		// 키보드로 연다. Safari 는 누른 단추에 초점을 주지 않아, 마우스로 열면 돌아올 초점이 없다
		await page.getByRole('button', { name: '사이드바 펴기' }).focus();
		await page.keyboard.press('Enter');
		const sheet = page.getByRole('dialog', { name: '사이드바' });
		await expect(sheet).toBeVisible();

		// 시트 위에 명령 팔레트를 연다
		const find = sheet.getByRole('button', { name: '찾기' });
		await find.focus();
		await page.keyboard.press('Enter');
		await expect(palette(page)).toBeVisible();

		await page.keyboard.press('Escape');
		await expect(palette(page)).toHaveCount(0);
		await expect(sheet).toBeVisible();
		await expect(find).toBeFocused();

		await page.keyboard.press('Escape');
		await expect(sheet).toHaveCount(0);
		await expect(page.getByRole('button', { name: '사이드바 펴기' })).toBeFocused();
	} finally {
		await context.close();
	}
});

test('명령 팔레트가 참고 id를 열고 한글 조합 밖에서만 참고 검색과 단축키 표가 열린다', async ({ page }) => {
	await open(page, '/decks');
	await page.keyboard.press('ControlOrMeta+k');
	const search = page.getByPlaceholder('동작, 테마, 페이지, 덱, 참고 찾기');
	await expect(search).toBeFocused();
	await search.fill(DECK);
	await expect(palette(page).getByRole('option', { name: new RegExp(TITLE) })).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL((url) => url.pathname === '/library' && url.searchParams.get('item') === DECK);
	await expect(tile(page, DECK)).toHaveAttribute('aria-pressed', 'true');
	const field = page.getByRole('searchbox', { name: '참고 검색' });
	for (const key of ['?', '/']) {
		expect(await dispatchKey(page, { key, code: 'Slash', shiftKey: key === '?', isComposing: true })).toBe(true);
	}
	await expect(field).not.toBeFocused();
	await expect(table(page)).toHaveCount(0);
	expect(await dispatchKey(page, { key: '?', code: 'Slash', shiftKey: true })).toBe(false);
	await expect(table(page).getByText('참고 검색', { exact: true })).toBeVisible();
	await page.keyboard.press('Escape');
	await expect(table(page)).toHaveCount(0);
	await expect(detail(page)).toBeVisible();
	expect(await dispatchKey(page, { key: '/', code: 'Slash' })).toBe(false);
	await expect(field).toBeFocused();
});

test('390px에서 시트 위의 팔레트로 참고를 선택하면 두 층이 닫히고 같은 화면의 주소만 바뀐다', async ({ page }) => {
	await page.setViewportSize(NARROW);
	await openNarrow(page, '/library');
	await expect(tile(page, DECK)).toBeVisible();
	const before = await page.evaluate(() => history.length);
	await button(page, '사이드바 펴기').click();
	const sheet = page.getByRole('dialog', { name: '사이드바' });
	await sheet.getByRole('button', { name: /^찾기/ }).click();
	const search = palette(page).getByPlaceholder('동작, 테마, 페이지, 덱, 참고 찾기');
	await expect(search).toBeFocused();
	await search.fill(DECK);
	await expect(palette(page).getByRole('option', { name: new RegExp(TITLE) })).toHaveAttribute('aria-selected', 'true');
	await page.keyboard.press('Enter');
	await expect(page).toHaveURL((url) => url.pathname === '/library' && url.searchParams.get('item') === DECK);
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(detail(page)).toBeVisible();
	// 연 상세만 방문 기록에 쌓인다. 뒤로 가면 참고 화면에 남고 상세만 닫힌다.
	expect(await page.evaluate(() => history.length)).toBe(before + 1);
	await page.goBack();
	await expect(page).toHaveURL((url) => url.pathname === '/library' && !url.searchParams.has('item'));
	await expect(detail(page)).toHaveCount(0);
});

test('접힌 메뉴를 열지 않고 편집기 경로로 검색하던 덱 목록에 돌아간다', async ({ page }) => {
	await page.setViewportSize({ width: 360, height: 720 });
	await openNarrow(page, '/decks?q=demo');
	await page.locator('[data-deck-id="demo"]').getByTestId('deck-edit').click();
	const path = page.getByRole('navigation', { name: '현재 경로' });
	await expect(path.getByRole('heading', { name: '덱 편집' })).toBeVisible();
	const decks = path.getByRole('link', { name: '덱 목록' });
	await expect(decks).toBeInViewport({ ratio: 1 });
	await decks.click();
	await expect(page).toHaveURL(/\/decks\?q=demo$/);
});

test('목록 이동은 검색과 함께, 작업 공간은 머리줄에 남고 보기마다 검색을 기억한다', async ({ page }) => {
	await page.setViewportSize(WIDE);
	await open(page, '/decks?q=demo');
	const header = page.locator('[data-slot="sidebar-inset"] > header');
	const views = page.locator('[data-slot="toolbar"]').getByRole('navigation', { name: '덱 보기 방식' });
	await expect(views.getByRole('link')).toHaveText(['덱 보기', '슬라이드 보기', '최종본']);
	await expect(header.getByTestId('workspace-menu')).toBeVisible();
	await expect(header.getByRole('navigation', { name: '덱 보기 방식' })).toHaveCount(0);

	for (const [name, title] of [['슬라이드 보기', '슬라이드'], ['최종본', '최종본'], ['덱 보기', '덱']] as const) {
		const link = views.getByRole('link', { name, exact: true });
		await link.click();
		await expect(header.getByRole('heading', { level: 1 })).toHaveText(title);
		await expect(views.locator('[aria-current="page"]')).toHaveText(name);
		const input = page.getByRole('searchbox', { name: title + ' 검색' });
		await expect(input).toHaveValue(title === '덱' ? 'demo' : '');
		if (title === '최종본') await input.fill('발표');
		for (const width of [320, 768, 1100]) {
			await page.setViewportSize({ width, height: 800 });
			await expect(link).toBeInViewport({ ratio: 1 });
			await expect(input).toBeInViewport({ ratio: 1 });
			await expectNoHorizontalOverflow(page);
		}
	}
	await views.getByRole('link', { name: '최종본' }).click();
	await expect(page.getByRole('searchbox', { name: '최종본 검색' })).toHaveValue('발표');
});
