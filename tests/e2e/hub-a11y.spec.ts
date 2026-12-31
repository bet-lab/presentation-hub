import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, type Browser, type Page } from '@playwright/test';
import { copyExampleContent, HUB_SCENES } from '../helpers/build.ts';
import { pressDeckMenu } from '../helpers/deck-menu.ts';
import { deckJson, putDeck } from '../helpers/decks.ts';
import { startHub, type Hub } from '../helpers/hub.ts';
import { axe, hydrated, hydratedNarrow } from '../helpers/hub-screen.ts';
import { assetGrid, drawn, editorPictures, firstEditorScene } from '../helpers/hub-editing.ts';
import { button, DECK, detail, FOURTH, loaded, tabTo, test, tile, TITLE } from '../helpers/library-e2e.ts';
import { sceneSite } from '../helpers/scene-site.ts';
import { cell, firstGrid, PAPER, readyStage, sources } from '../helpers/theme-e2e.ts';
import { themeCss } from '../helpers/theme.ts';
import { editPages, open, reviewSite } from './deck-review-fixture.ts';

// 허브 화면의 접근성. 화면(덱 목록, 편집기, 장면, 참고, 애셋과 테마)과 연 상태(명령 팔레트, 단축키 표, 작업 공간 메뉴, 카드의 메뉴, 테마 오류 대화창, 좁은 폭의
// 사이드바 시트)를 밝게·어둡게 연 뒤 axe 로 보고, impact 가 serious·critical 인 위반이 없어야 한다. 그보다 낮은 것은 시험의
// 첨부(axe-*.json)에 남기기만 한다.
// 화면은 공유 서버(예제 내용)로 본다. 테마 오류 대화창과 카드의 상태가 섞인 덱 목록은 예제 내용을 리포 밖에 복사해 고친 사본에
// 허브를 따로 띄워 본다. 사본에는 정적 검사에 걸리는 테마 하나와, 구간이 없는 덱·읽지 못하는 덱·경고가 있는 덱·그림을
// 받지 못할 덱을 더한다.

const WIDE = { width: 1440, height: 900 };
const NARROW = { width: 390, height: 844 };
const WAIT = 45_000;
const SCHEMES = [
	['light', '밝게'],
	['dark', '어둡게']
] as const;
type Scheme = (typeof SCHEMES)[number][0];

/** 그림을 받지 못할 덱. 그림 요청을 503 으로 돌린다 */
const UNDRAWN = 'undrawn-deck';

const palette = (page: Page) => page.getByRole('dialog', { name: '명령 팔레트' });
const shortcuts = (page: Page) => page.getByRole('dialog', { name: '단축키' });
const pictureState = (page: Page, id: string) => page.locator(`[data-deck-picture="${id}"] [data-picture]`);
const row = (page: Page, id: string) => page.locator(`[data-testid="deck-row"][data-deck-id="${id}"]`);

/** 고른 밝기가 문서에 걸렸는지 본다 */
const expectScheme = (page: Page, scheme: Scheme): Promise<void> =>
	expect(page.locator('html')).toHaveClass(scheme === 'dark' ? /\bdark\b/ : /^(?!.*\bdark\b)/);

/**
 * 지금 화면을 axe 로 보고 serious·critical 위반이 없는지 본다. 실패 글에는 규칙 id 와 걸린 요소의 선택자가 실린다.
 * 모든 위반(낮은 등급 포함)은 name 으로 첨부해 둔다
 */
async function expectNoSeriousViolations(page: Page, name: string): Promise<void> {
	const found = (await axe(page)).map((v) => ({
		rule: v.id,
		impact: v.impact ?? 'unknown',
		targets: v.nodes.map((node) => node.target.map(String).join(' '))
	}));
	await test.info().attach(`axe-${name}.json`, { body: JSON.stringify(found, null, 2), contentType: 'application/json' });
	const serious = found
		.filter((v) => v.impact === 'serious' || v.impact === 'critical')
		.flatMap((v) => v.targets.map((target) => `${v.rule} (${v.impact}): ${target}`));
	// 한 경우가 걸려도 나머지 경우를 마저 보아, 한 번에 걸린 것을 모두 보인다
	expect.soft(serious, name).toEqual([]);
}

/** 밝기를 고른 새 브라우저 문맥에서 일한다. 고른 밝기는 localStorage 에 남으므로 경우마다 새 문맥이다 */
async function inContext(
	browser: Browser,
	baseURL: string | undefined,
	o: { scheme: Scheme; viewport: { width: number; height: number } },
	run: (page: Page) => Promise<void>
): Promise<void> {
	const context = await browser.newContext({ baseURL, viewport: o.viewport, colorScheme: o.scheme });
	try {
		await run(await context.newPage());
	} finally {
		await context.close();
	}
}

// ---------- 고친 내용 사본 ----------

type Site = { hub: Hub; close(): Promise<void> };
let site: Site;

test.beforeAll(async () => {
	test.setTimeout(120_000);
	const content = await copyExampleContent();
	try {
		const root = content.root;
		// 계약 이름 하나를 빼 정적 검사에 걸리는 테마
		await mkdir(dirname(join(root, 'themes', 'no-accent', 'theme.css')), { recursive: true });
		await writeFile(join(root, 'themes', 'no-accent', 'theme.css'), themeCss('no-accent', '', ['--color-accent']));
		await putDeck(root, 'empty-deck', deckJson({ id: 'empty-deck', title: '구간이 없는 덱' }));
		await putDeck(root, 'broken-deck', '{ "v": 1');
		await putDeck(
			root,
			'warned-deck',
			deckJson({
				id: 'warned-deck',
				title: '경고가 붙은 덱',
				canvas: { w: 1280, h: 800 },
				segments: [{ id: 'gone', scene: 'no-such-scene', sceneVersion: 1, seed: 0, props: {}, beats: [] }]
			})
		);
		const demo: unknown = JSON.parse(await readFile(join(root, 'decks', 'demo', 'deck.json'), 'utf8'));
		await putDeck(root, UNDRAWN, `${JSON.stringify(Object.assign({}, demo, { id: UNDRAWN, title: '그리지 못한 덱' }), null, 2)}\n`);
		const hub = await startHub({ content: root });
		site = {
			hub,
			close: async () => {
				await hub.close();
				await content.cleanup();
			}
		};
	} catch (error) {
		await content.cleanup();
		throw error;
	}
});

test.afterAll(async () => {
	await site?.close();
});

test('화면마다 밝게·어둡게, 대화창·메뉴·명령 팔레트를 연 상태에서 axe serious·critical 이 0 이다', async ({ browser, baseURL }) => {
	test.setTimeout(300_000);
	for (const [scheme, label] of SCHEMES) {
		await inContext(browser, baseURL, { scheme, viewport: WIDE }, async (page) => {
			await test.step(`/decks 카드 격자 · ${label}`, async () => {
				await page.goto('/decks');
				await expect(pictureState(page, 'demo')).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
				await hydrated(page);
				await expectScheme(page, scheme);
				await expectNoSeriousViolations(page, `decks-grid-${scheme}`);
			});

			await test.step(`/decks?view=table · ${label}`, async () => {
				await page.goto('/decks?view=table');
				await expect(row(page, 'demo')).toBeVisible({ timeout: WAIT });
				await hydrated(page);
				await expectNoSeriousViolations(page, `decks-table-${scheme}`);
			});

			await test.step(`/library의 격자·옆 패널과 열린 층 · ${label}`, async () => {
				await page.goto('/library');
				await hydrated(page);
				await expectScheme(page, scheme);
				await loaded(page.getByRole('group', { name: '참고 목록' }).locator('img'), 6);
				await expect(page.getByRole('article', { name: /차트에서 먼저/ })).toBeVisible();
				await expectNoSeriousViolations(page, `library-grid-${scheme}`);

				await page.goto(FOURTH);
				await expect(page.getByRole('complementary', { name: TITLE })).toBeVisible();
				await expect(button(detail(page), '4쪽')).toHaveAttribute('aria-pressed', 'true');
				await loaded(detail(page).getByRole('img'));
				await expectNoSeriousViolations(page, `library-panel-${scheme}`);
				await tile(page, DECK).focus();
				await page.keyboard.press('Shift+Slash');
				await expect(shortcuts(page).getByText('참고 검색')).toBeVisible();
				await expectNoSeriousViolations(page, `library-shortcuts-${scheme}`);
				await page.keyboard.press('Escape');
				await expect(shortcuts(page)).toHaveCount(0);
				await page.keyboard.press('ControlOrMeta+k');
				await palette(page).getByRole('combobox').fill(TITLE);
				await expect(palette(page).getByRole('option', { name: new RegExp(TITLE) })).toBeVisible();
				await expectNoSeriousViolations(page, `library-palette-${scheme}`);
				await page.keyboard.press('Escape');
				await expect(palette(page)).toHaveCount(0);
				await page.getByTestId('workspace-menu').click();
				await expect(page.getByRole('menu')).toBeVisible();
				await expectNoSeriousViolations(page, `library-menu-${scheme}`);
				await page.keyboard.press('Escape');
				await expect(page.getByRole('menu')).toHaveCount(0);
				await expect(detail(page)).toBeVisible();
			});

			await test.step(`명령 팔레트를 연 /slides · ${label}`, async () => {
				await page.goto('/slides');
				await hydrated(page);
				await page.keyboard.press('ControlOrMeta+k');
				await expect(palette(page)).toBeVisible();
				await expect(palette(page).getByRole('option', { name: /작은 규칙이 만드는 무늬/ })).toBeVisible();
				await expectNoSeriousViolations(page, `palette-${scheme}`);
				await page.keyboard.press('Escape');
				await expect(palette(page)).toHaveCount(0);
			});

			await test.step(`단축키 표를 연 /slides · ${label}`, async () => {
				await page.locator('main').last().click({ position: { x: 4, y: 4 } });
				await page.keyboard.press('Shift+Slash');
				await expect(shortcuts(page)).toBeVisible();
				await expectNoSeriousViolations(page, `shortcuts-${scheme}`);
				await page.keyboard.press('Escape');
				await expect(shortcuts(page)).toHaveCount(0);
			});

			await test.step(`작업 공간 메뉴를 연 /slides(열 수 있는 줄과 열 수 없는 줄) · ${label}`, async () => {
				await page.route('**/workspaces.json', (route) =>
					route.fulfill({
						json: {
							workspaces: [
								{ name: 'draft', branch: 'draft', openable: true, blocked: null },
								{ name: 'Bad_Name', branch: null, openable: false, blocked: '이름은 소문자·숫자·하이픈으로 64자까지 쓸 수 있습니다' }
							]
						}
					})
				);
				const trigger = page.getByTestId('workspace-menu');
				await trigger.click();
				const menu = page.getByRole('menu');
				await expect(menu).toBeVisible();
				await expect(menu.getByTestId('workspace-menu-item')).toHaveCount(2);
				await expect(menu.locator('[data-workspace-name="Bad_Name"]')).toHaveAttribute('aria-disabled', 'true');
				await expectNoSeriousViolations(page, `workspace-menu-${scheme}`);
				await page.keyboard.press('Escape');
				await expect(menu).toHaveCount(0);
				await page.unrouteAll({ behavior: 'wait' });
			});

			await test.step(`테마 오류 대화창을 연 /slides(걸린 테마가 있는 내용) · ${label}`, async () => {
				await page.goto(`${site.hub.url}/slides`);
				await hydrated(page);
				const button = page.locator('header').getByRole('button', { name: /^테마 오류/ });
				await button.click();
				const dialog = page.getByRole('dialog', { name: '테마 오류' });
				await expect(dialog).toBeVisible();
				await expect(dialog.getByTestId('theme-error')).toHaveCount(1);
				await expectNoSeriousViolations(page, `theme-errors-${scheme}`);
				await page.keyboard.press('Escape');
				await expect(dialog).toHaveCount(0);
			});

			await test.step(`카드의 상태가 섞인 /decks · ${label}`, async () => {
				// 없는 장면 경고와 그림 실패를 따로 볼 수 있게 경고 카드에는 정상 PNG 를 준다.
				await page.route('**/decks/warned-deck/thumbnails/0*', (route) =>
					route.fulfill({ path: join(import.meta.dirname, 'present.spec.ts-snapshots', 'stop-1-chrome-linux.png') })
				);
				await page.route(`**/decks/${UNDRAWN}/thumbnails/0*`, (route) =>
					route.fulfill({ status: 503, contentType: 'text/plain; charset=utf-8', body: '아직 성공한 세대가 없어 발표 화면을 낼 수 없다.' })
				);
				await page.goto(`${site.hub.url}/decks`);
				await expect(pictureState(page, 'demo')).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
				await expect(pictureState(page, 'warned-deck')).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
				await expect(page.locator('[data-deck-id="warned-deck"]').getByTestId('deck-warning-count')).toHaveText('경고 1');
				await expect(pictureState(page, UNDRAWN)).toHaveAttribute('data-picture', 'failed', { timeout: WAIT });
				await expect(pictureState(page, 'empty-deck')).toHaveAttribute('data-picture', 'no-segments');
				await expect(page.locator('[data-testid="deck-card"][data-deck-id="broken-deck"]')).toContainText('덱을 불러오지 못했습니다.');
				await hydrated(page);
				await expectNoSeriousViolations(page, `decks-mixed-grid-${scheme}`);
			});

			await test.step(`카드의 상태가 섞인 /decks?view=table · ${label}`, async () => {
				await page.goto(`${site.hub.url}/decks?view=table`);
				for (const id of ['demo', 'empty-deck', 'broken-deck', 'warned-deck', UNDRAWN]) await expect(row(page, id)).toBeVisible({ timeout: WAIT });
				await expect(row(page, 'warned-deck').getByTestId('deck-warning-count')).toHaveText('경고 1');
				await hydrated(page);
				await expectNoSeriousViolations(page, `decks-mixed-table-${scheme}`);
				await page.unrouteAll({ behavior: 'wait' });
			});
		});

		await inContext(browser, baseURL, { scheme, viewport: NARROW }, async (page) => {
			await test.step(`390px 폭의 사이드바 시트를 연 /decks · ${label}`, async () => {
				await page.goto('/decks');
				await hydratedNarrow(page);
				await expect(pictureState(page, 'demo')).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
				await page.getByRole('button', { name: '사이드바 펴기' }).click();
				const sheet = page.getByRole('dialog', { name: '사이드바' });
				await expect(sheet).toBeVisible();
				await expectScheme(page, scheme);
				await expectNoSeriousViolations(page, `sheet-${scheme}`);
			});
		});
	}
});

test('실험의 장면 화면이 두 밝기에서 axe serious·critical 이 0 이다', async ({ browser }) => {
	test.setTimeout(180_000);
	const scenes = await sceneSite();
	try {
		for (const [scheme] of SCHEMES) {
			await inContext(browser, scenes.hub.url, { scheme, viewport: WIDE }, async (page) => {
				await page.route('**/scenes/chart/thumbnail*', (route) => route.fulfill({ status: 503, body: '' }));
				await page.goto(`${scenes.url}/scenes`);
				await expect(page.getByTestId('scene-item').locator('[data-picture="failed"]')).toHaveCount(1, { timeout: WAIT });
				await expect(page.getByTestId('scene-item').locator('[data-picture="drawn"]')).toHaveCount(HUB_SCENES.length, { timeout: WAIT });
				await expect(page.getByTestId('scene-player')).toHaveAttribute('data-mounted', 'big-number', { timeout: WAIT });
				await hydrated(page);
				await expectScheme(page, scheme);
				await expectNoSeriousViolations(page, `scenes-${scheme}`);
			});
		}
	} finally {
		await scenes.close();
	}
});

test('편집기와 애셋의 두 밝기에서 키보드로 연 대화창·메뉴·팔레트까지 axe serious·critical 이 0 이다', async ({ browser, library }) => {
	test.setTimeout(180_000);
	// 쓰기 권한이 있어야 여는 대화창까지 보려고 공개 예제의 독립 Git을 쓴다. 모든 조작은 확정 전에 취소한다.
	const hub = await library.start();
	for (const [scheme, label] of SCHEMES) {
		await inContext(browser, hub.url, { scheme, viewport: WIDE }, async (page) => {
			await test.step(`편집기와 단축키 표·명령 팔레트 · ${label}`, async () => {
				await page.goto('/decks/demo/edit');
				await hydrated(page);
				await expectScheme(page, scheme);
				await firstEditorScene(page);
				await editorPictures(page);
				await expectNoSeriousViolations(page, 'editor-' + scheme);

				const first = page.locator('[data-segment-id="board-rules"]');
				await tabTo(page, first);
				await page.keyboard.press('Shift+Slash');
				await expect(shortcuts(page).getByText('슬라이드 집기·놓기')).toBeVisible();
				await expectNoSeriousViolations(page, 'editor-shortcuts-' + scheme);
				await page.keyboard.press('Escape');
				await expect(first).toBeFocused();

				await page.keyboard.press('ControlOrMeta+k');
				await expect(palette(page).getByRole('option', { name: '슬라이드 추가' })).toBeEnabled();
				await expect(palette(page).getByRole('option', { name: '덱', exact: true })).toBeVisible();
				await expectNoSeriousViolations(page, 'editor-palette-' + scheme);
				await page.keyboard.press('Escape');
				await expect(first).toBeFocused();

				await page.keyboard.press('Shift+ArrowDown');
				await expect(page.locator('[data-segment-id][aria-pressed="true"]')).toHaveCount(2);
				await expect(page.locator('[data-chosen-count]')).toHaveText('2장 선택');
				await expectNoSeriousViolations(page, 'editor-chosen-' + scheme);
				await page.getByRole('button', { name: '전체 보기', exact: true }).click();
				await expect(page.locator('[data-slide-grid] [aria-pressed="true"]')).toHaveCount(2);
				await expectNoSeriousViolations(page, 'editor-grid-' + scheme);
				await page.getByRole('button', { name: '전체 보기 닫기' }).click();
				await expect(page.locator('[data-slide-grid]')).toHaveCount(0);
				const now = page.locator('[data-segment-id][aria-current="true"]');
				const more = page.locator('[data-group]').filter({ has: now }).getByRole('button', { name: / 메뉴$/ });
				await tabTo(page, more);
				await page.keyboard.press('Enter');
				await expect(page.getByRole('menu', { name: '슬라이드 메뉴' })).toContainText('슬라이드 2장');
				await expectNoSeriousViolations(page, 'editor-segment-menu-' + scheme);
				await page.getByRole('menuitem', { name: '다른 덱으로 이동…' }).press('Enter');
				const send = page.getByRole('dialog', { name: '슬라이드 2장을 다른 덱으로 보내기' });
				const receiver = send.getByRole('radio', { name: /^세포 자동자를 알린 세 편의 글/ });
				await tabTo(page, receiver);
				await page.keyboard.press('Space');
				await expect(receiver).toBeChecked();
				await expect(send.getByRole('combobox', { name: '넣을 위치' })).toBeEnabled();
				await expectNoSeriousViolations(page, 'editor-send-' + scheme);
				await page.keyboard.press('Escape');
				await expect(send).toHaveCount(0);
				await expect(more).toBeFocused();
				await page.keyboard.press('Enter');
				await expect(page.getByRole('menu', { name: '슬라이드 메뉴' })).toBeVisible();
				await page.keyboard.press('Escape');
				await expect(page.getByRole('menu')).toHaveCount(0);
				await expect(now).toBeFocused();
				await page.keyboard.press('Escape');
				await page.keyboard.press('ArrowUp');
				await expect(first).toBeFocused();

				const add = button(page, '슬라이드 추가');
				await tabTo(page, add);
				await page.keyboard.press('Enter');
				const browser = page.locator('[data-scene-browser]');
				await browser.getByRole('radio', { name: /^만든 슬라이드/ }).click();
				await loaded(browser.locator('[data-made-slide] img').first());
				await expectNoSeriousViolations(page, 'editor-made-' + scheme);
				await tabTo(page, button(browser, '여러 장 고르기'));
				await page.keyboard.press('Enter');
				const source = page.getByRole('dialog', { name: '다른 덱에서 슬라이드 가져오기' });
				const slide = source.locator('[data-source-slide]').first();
				await loaded(slide.locator('img'));
				await tabTo(page, slide);
				await page.keyboard.press('Space');
				await expect(slide).toHaveAttribute('aria-pressed', 'true');
				await expectNoSeriousViolations(page, 'editor-import-' + scheme);
				await source.getByRole('searchbox', { name: '덱 검색' }).fill('없는 덱');
				await expect(source.getByText('맞는 덱이 없습니다.')).toBeVisible();
				await expectNoSeriousViolations(page, 'editor-import-none-' + scheme);
				await page.keyboard.press('Escape');
				await expect(add).toBeFocused();
			});

			await test.step(`슬라이드 설정과 애셋 선택 · ${label}`, async () => {
				const settings = button(page, '슬라이드 설정');
				await tabTo(page, settings);
				await page.keyboard.press('Enter');
				const dialog = page.getByRole('dialog', { name: '슬라이드 설정' });
				await expect(dialog.getByRole('combobox', { name: '슬라이드 모양' })).toBeVisible();
				await expectNoSeriousViolations(page, 'editor-segment-' + scheme);
				await page.keyboard.press('Escape');
				await expect(settings).toBeFocused();

				// Tab은 지금 구간에만 멈추고, 다른 구간에는 방향키로 간다
				const segment = page.locator('[data-segment-id="rule-30"]');
				await tabTo(page, page.locator('[data-segment-id="board-rules"]'), 40, true);
				await page.keyboard.press('ArrowDown');
				await page.keyboard.press('ArrowDown');
				await expect(segment).toBeFocused();
				await drawn(page, 'rule-30');
				const choose = button(page, '애셋 선택');
				await tabTo(page, choose);
				await page.keyboard.press('Enter');
				const option = page.getByRole('dialog').getByRole('button', { name: /규칙 90의 반복무늬/ });
				await loaded(option.locator('img'));
				await expectNoSeriousViolations(page, 'editor-asset-' + scheme);
				await page.keyboard.press('Escape');
				await expect(choose).toBeFocused();
				await expect(button(page, '되돌리기')).toBeDisabled();
			});

			await test.step(`카드의 메뉴를 연 덱 목록 · ${label}`, async () => {
				await page.goto('/decks');
				await hydrated(page);
				await expectScheme(page, scheme);
				await expect(pictureState(page, 'demo')).toHaveAttribute('data-picture', 'drawn', { timeout: WAIT });
				await pressDeckMenu(page, '작은 규칙이 만드는 무늬');
				await expect(page.getByRole('menuitem', { name: '삭제', exact: true })).toBeEnabled();
				await expectNoSeriousViolations(page, 'decks-menu-' + scheme);
			});

			await test.step(`애셋 목록과 작업 공간 메뉴·명령 팔레트 · ${label}`, async () => {
				await page.goto('/assets');
				await hydrated(page);
				await expectScheme(page, scheme);
				await assetGrid(page);
				await expectNoSeriousViolations(page, 'assets-grid-' + scheme);
				const menu = page.getByTestId('workspace-menu');
				await tabTo(page, menu);
				await page.keyboard.press('Enter');
				await expect(page.getByRole('menuitem', { name: '새 실험' })).toBeEnabled();
				await expectNoSeriousViolations(page, 'assets-menu-' + scheme);
				await page.keyboard.press('Escape');
				await expect(menu).toBeFocused();
				await page.keyboard.press('ControlOrMeta+k');
				await expect(palette(page).getByRole('option', { name: '애셋', exact: true })).toBeVisible();
				await palette(page).getByRole('combobox').fill('규칙 90');
				await expect(palette(page).getByRole('option', { name: /규칙 90의 반복무늬/ })).toBeVisible({ timeout: WAIT });
				await expectNoSeriousViolations(page, 'assets-palette-' + scheme);
				await page.keyboard.press('Escape');
				await expect(menu).toBeFocused();
			});

			await test.step(`참고에서 가져오기와 취소 뒤 초점 복귀 · ${label}`, async () => {
				const extract = button(page, '참고에서 가져오기');
				await tabTo(page, extract);
				await page.keyboard.press('Enter');
				const source = page.getByRole('button', { name: /같은 시작, 다른 규칙/ });
				await tabTo(page, source);
				await page.keyboard.press('Enter');
				await loaded(page.getByRole('img', { name: '같은 시작, 다른 규칙' }));
				await expect(page.getByRole('spinbutton', { name: '너비 (px)' })).toHaveValue('1280');
				await expectNoSeriousViolations(page, 'assets-extract-' + scheme);
				await page.keyboard.press('Escape');
				await expect(source).toBeVisible();
				await page.keyboard.press('Escape');
				await expect(extract).toBeFocused();
			});
		});
	}
});

test('만든 비율이 다른 덱의 화면 맞춤과 덱 설정의 두 밝기에서 axe serious·critical 이 0 이다', async ({ browser, library }) => {
	test.setTimeout(120_000);
	const { root, git } = library.repo;
	const deck: { canvas: object; type?: object; segments: { canvas?: object }[] } =
		JSON.parse(await readFile(join(root, 'decks/demo/deck.json'), 'utf8'));
	for (const segment of deck.segments) segment.canvas = deck.canvas;
	deck.canvas = { w: 1280, h: 800 };
	deck.type = { scale: 1.1 };
	await putDeck(root, 'demo', JSON.stringify(deck, null, 2) + '\n');
	await git('add', '-A');
	await git('commit', '-qm', '만든 비율이 다른 덱');
	const hub = await library.start();
	for (const [scheme, label] of SCHEMES) {
		await inContext(browser, hub.url, { scheme, viewport: WIDE }, async (page) => {
			await test.step(`화면 맞춤과 덱 설정 · ${label}`, async () => {
				await page.goto('/decks/demo/edit');
				await hydrated(page);
				await expectScheme(page, scheme);
				await firstEditorScene(page);
				await expect(page.locator('[data-segment-fit]').getByRole('radio', { name: '모양 그대로' })).toBeChecked();
				await expectNoSeriousViolations(page, 'editor-segment-fit-' + scheme);
				await page.locator('[data-inspector]').getByRole('radio', { name: '덱 설정', exact: true }).click();
				await expect(page.locator('[data-ratio-fit]')).toBeVisible();
				await expect(page.getByLabel('제목 글꼴')).toBeEnabled();
				await expectNoSeriousViolations(page, 'editor-deck-settings-' + scheme);
			});
		});
	}
});

test('무대에서 고른 요소와 단 비율, 고친 요소 목록의 두 밝기에서 axe serious·critical 이 0 이다', async ({ browser, library }) => {
	test.setTimeout(120_000);
	const { root, git } = library.repo;
	const deck: { segments: { id: string; adjust?: object[] }[] } = JSON.parse(await readFile(join(root, 'decks/demo/deck.json'), 'utf8'));
	for (const segment of deck.segments) if (segment.id === 'rule-30') segment.adjust = [{ at: '/title', size: 60 }, { at: '/nothing', size: 20 }];
	await putDeck(root, 'demo', JSON.stringify(deck, null, 2) + '\n');
	await git('add', '-A');
	await git('commit', '-qm', '고친 요소가 있는 덱');
	const hub = await library.start();
	for (const [scheme, label] of SCHEMES) {
		await inContext(browser, hub.url, { scheme, viewport: WIDE }, async (page) => {
			await test.step(`고른 요소 · ${label}`, async () => {
				await page.goto('/decks/demo/edit');
				await hydrated(page);
				await expectScheme(page, scheme);
				await firstEditorScene(page);
				await page.locator('[data-segment-id="rule-30"]').click();
				await drawn(page, 'rule-30');
				const list = page.locator('[data-adjust-list]');
				await list.locator('summary').click();
				await expect(list).toContainText('이 장면에 없음');
				// 고친 요소의 이름을 누르면 무대에서 그 요소를 고른다. 자판만으로 고르는 길이다
				await list.getByRole('button', { name: /글자 크기 60px/ }).press('Enter');
				await expect(page.locator('[data-element-box]')).toBeVisible();
				await expect(page.locator('[data-element-panel]')).toBeVisible();
				await expect(page.locator('[data-column-split]')).toBeVisible();
				await expectNoSeriousViolations(page, 'editor-element-' + scheme);
			});
		});
	}
});

test('이력을 연 편집기와 지난 판을 보는 편집기의 두 밝기와 두 폭에서 axe serious·critical 이 0 이다', async ({ browser, library }) => {
	test.setTimeout(240_000);
	const { root, git } = library.repo;
	const file = join(root, 'decks/demo/deck.json');
	const text = await readFile(file, 'utf8');
	const deck: { segments: { id: string; part?: string; props: object }[] } = JSON.parse(text);
	for (const segment of deck.segments) if (segment.part) Object.assign(segment.props, { title: '첫 제목' });
	// 고칠 수 있는 판, 고를 수 없는 지운 판과 지금 판이 함께 나온다
	for (const [title, now] of [['저장 (setProps)', JSON.stringify(deck, null, 2) + '\n'], ['삭제', null], ['삭제 되돌리기', text]] as const) {
		if (now === null) await rm(file);
		else await putDeck(root, 'demo', now);
		await git('add', '-A');
		await git('commit', '-qm', '덱 demo ' + title);
	}
	const hub = await library.start();
	for (const [scheme, label] of SCHEMES) {
		for (const [viewport, width] of [[WIDE, '넓게'], [NARROW, '좁게']] as const) {
			await inContext(browser, hub.url, { scheme, viewport }, async (page) => {
				await test.step(`이력과 지난 판 · ${label} · ${width}`, async () => {
					const name = scheme + '-' + viewport.width;
					await page.goto('/decks/demo/edit');
					await (viewport === WIDE ? hydrated(page) : hydratedNarrow(page));
					await expectScheme(page, scheme);
					await firstEditorScene(page);
					await button(page, '이력').click();
					const versions = page.locator('[data-history] [data-version]');
					await expect(versions).toHaveCount(4, { timeout: WAIT });
					await expectNoSeriousViolations(page, 'editor-history-' + name);
					await versions.filter({ hasText: '편집기에서 저장' }).click();
					// 첫 구간은 이어진 구간이라 하나만 되돌리는 단추가 꺼진다
					await expect(page.locator('[data-history-bar]')).toContainText('이어진 슬라이드는 함께 되돌려야 합니다.', { timeout: WAIT });
					await expect(page.locator('[data-version-mark]')).toHaveCount(2);
					await drawn(page, 'board-rules');
					await expectNoSeriousViolations(page, 'editor-past-version-' + name);
				});
			});
		}
	}
});

test('비교 화면과 합칠 수 없는 까닭, 돌려보낸 뒤의 창, 좁은 화면의 두 밝기에서 axe serious·critical 이 0 이다', async ({ browser, browserName }) => {
	test.setTimeout(300_000);
	const site = await reviewSite(browserName === 'webkit' ? 'webkit' : 'chromium');
	try {
		const trial = await site.take('review');
		await editPages(trial);
		await trial.save();
		for (const [scheme, label] of SCHEMES) {
			await inContext(browser, site.url, { scheme, viewport: WIDE }, async (page) => {
				await test.step('비교 화면 · ' + label, async () => {
					await open(page, site, 'review', '?deck=pages&segment=rule-30');
					await expectScheme(page, scheme);
					await loaded(page.locator('figure[data-side] img'), 2);
					await page.getByRole('textbox', { name: '고칠 점' }).fill('요점의 순서를 바꿔 주세요.');
					await page.getByRole('button', { name: '남기기' }).click();
					await expect(page.locator('[data-note]')).toHaveCount(1);
					await expectNoSeriousViolations(page, 'review-' + scheme);
					await page.getByRole('button', { name: '고칠 점 1개 요청으로 저장' }).click();
					await expect(page.getByRole('dialog')).toContainText('고칠 점을 요청으로 남겼습니다.', { timeout: WAIT });
					await expectNoSeriousViolations(page, 'review-returned-' + scheme);
				});
			});
		}
		// 저장하지 않은 변경이 있으면 합칠 수 없는 까닭이 뜬다.
		const deck = await trial.read('cards');
		await trial.write('cards', { ...deck, title: '저장하지 않은 제목' });
		for (const [scheme, label] of SCHEMES) {
			await inContext(browser, site.url, { scheme, viewport: NARROW }, async (page) => {
				await test.step('좁은 비교 화면과 막는 까닭 · ' + label, async () => {
					await open(page, site, 'review', '?deck=pages&segment=rule-90');
					await expectScheme(page, scheme);
					await expect(page.locator('[data-block=dirty]')).toBeVisible();
					await expect(page.locator('[data-side=next] [data-missing]')).toBeVisible();
					await loaded(page.locator('[data-side=now] img'), 1);
					await expectNoSeriousViolations(page, 'review-blocked-' + scheme);
				});
			});
		}
	} finally {
		await site.close();
	}
});

test('테마 격자·나란히·확대·출처·메뉴와 명령 팔레트의 두 밝기에서 axe serious·critical 이 0 이다', async ({ browser, baseURL }) => {
	test.setTimeout(180_000);
	for (const [scheme, label] of SCHEMES) {
		await inContext(browser, baseURL, { scheme, viewport: WIDE }, async (page) => {
			await test.step('테마 견주기 · ' + label, async () => {
				await page.goto('/themes');
				await hydrated(page);
				await expectScheme(page, scheme);
				await firstGrid(page);
				await page.evaluate(() => document.fonts.ready.then(() => undefined));
				await expectNoSeriousViolations(page, 'themes-grid-' + scheme);

				await page.getByTestId('workspace-menu').click();
				await expect(page.getByRole('menu')).toBeVisible();
				await expectNoSeriousViolations(page, 'themes-menu-' + scheme);
				await page.keyboard.press('Escape');
				await expect(page.getByRole('menu')).toHaveCount(0);

				await page.keyboard.press('ControlOrMeta+k');
				await expect(palette(page).getByRole('option', { name: '테마', exact: true })).toBeVisible();
				await expectNoSeriousViolations(page, 'themes-palette-' + scheme);
				await page.keyboard.press('Escape');
				await expect(palette(page)).toHaveCount(0);

				await button(page, '나란히').click();
				await loaded(page.locator('[data-board] [data-stop] img'), 2);
				await expectNoSeriousViolations(page, 'themes-pair-' + scheme);
				await cell(page, PAPER, 0).click();
				await readyStage(page, PAPER, 0);
				await page.locator('[data-table] summary').click();
				await expect(page.locator('[data-table] table')).toBeVisible();
				await expectNoSeriousViolations(page, 'themes-large-' + scheme);

				await sources(page, PAPER).getByRole('button').first().click();
				const reference = page.getByRole('dialog', { name: TITLE });
				await expect(button(reference, '4쪽')).toHaveAttribute('aria-pressed', 'true');
				await loaded(reference.getByRole('img'));
				await expectNoSeriousViolations(page, 'themes-source-' + scheme);
			});
		});
	}
});
