import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { copyExampleContent } from '../helpers/build.ts';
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

async function putDeck(root: string, id: string, text: string): Promise<void> {
	await mkdir(join(root, 'decks', id), { recursive: true });
	await writeFile(join(root, 'decks', id, 'deck.json'), text);
}

/** 예제 내용을 복사해 prepare 로 고친 뒤 허브를 띄운다 */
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
	await presenter.waitForURL(/\/decks\/demo\/present$/);
	await presenter.close();
	// 허브의 창은 그 자리에 남는다
	await expect(page).toHaveURL(/\/decks$/);

	// 그림 자리 전체를 눌러도 발표 화면이 열린다
	const picture = page.locator('[data-deck-picture="demo"]');
	await expect(picture).toHaveCount(1);
	const again = context.waitForEvent('page');
	await picture.click({ position: { x: 20, y: 20 } });
	const second = await again;
	await second.waitForURL(/\/decks\/demo\/present$/);
	await second.close();

	// 표에서도 제목이 발표 링크다
	await formItem(page, '표로 보기').click();
	const tableTitle = row(page, 'demo').getByRole('link', { name: DEMO_TITLE });
	await expect(tableTitle).toHaveAttribute('target', '_blank');
	await expect(tableTitle).toHaveAttribute('rel', 'external noopener');
	const fromTable = context.waitForEvent('page');
	await tableTitle.click();
	const third = await fromTable;
	await third.waitForURL(/\/decks\/demo\/present$/);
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

test('거르개에 맞는 덱이 없으면 그렇게 적는다', async ({ page }) => {
	await openDecks(page, '/decks', 'demo');
	await expect(page.getByTestId('deck-count')).toHaveText('덱 1개');
	await filter(page).fill('없는 덱');
	await expect(page.getByTestId('deck-list-no-match')).toHaveText('거르개에 맞는 덱이 없습니다.');
	await expect(page.getByTestId('deck-count')).toHaveText('1개 가운데 0개');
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
		await expect(page.getByTestId('deck-card')).toHaveCount(4);
		await expect(page.getByTestId('deck-count')).toHaveText('덱 4개');

		// 제목을 대소문자 가리지 않고 거른다
		await filter(page).fill('QUARTER');
		await expect(page).toHaveURL(/\/decks\?q=QUARTER$/);
		await expect(page.getByTestId('deck-card')).toHaveCount(1);
		await expect(card(page, 'quarterly-review')).toBeVisible();
		await expect(page.getByTestId('deck-count')).toHaveText('4개 가운데 1개');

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
		await expect(page.getByTestId('deck-card')).toHaveCount(4);
		await expect(page.getByTestId('deck-count')).toHaveText('덱 4개');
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
});
