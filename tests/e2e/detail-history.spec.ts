/** 상세나 크게 보기를 여닫는 방문 기록. 여는 것만 쌓이고, 뒤로 가기는 화면을 떠나지 않고 연 것만 닫는다. */
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { HUB } from '../helpers/build.ts';
import { run } from '../helpers/hub-commands.ts';
import { button, test, TITLE } from '../helpers/library-e2e.ts';
import { seedRequests } from '../helpers/request-list-e2e.ts';
import { NIGHT, PAPER, row, stage } from '../helpers/theme-e2e.ts';

/** 새 허브는 첫 세대를 짓고 요청의 대상을 모두 확인한 뒤에야 목록을 보인다. */
const OPEN = { timeout: 45_000 };
const SIZES = [{ width: 1280, height: 720 }, { width: 390, height: 844 }];

type Screen = {
	path: string;
	/** 상세가 열렸을 때 주소에 있는 이름 */
	key: string;
	opener: Locator;
	opened: Locator;
	close: Locator;
	/** 상세가 목록 옆에 붙는가. 붙으면 연 동안 목록을 옮긴 자리를 닫은 뒤에도 지킨다 */
	beside?: boolean;
	/** 연 채로 다른 것을 보는 동작. 기록을 쌓지 않는다 */
	next: () => Promise<unknown>;
};

const wide = (page: Page) => (page.viewportSize()?.width ?? 0) >= 1024;

const screens: Record<string, (page: Page) => Screen> = {
	'참고의 상세': (page) => {
		const opened = page.locator('[aria-labelledby="library-detail-title"]');
		return {
			path: '/library', key: 'item', beside: wide(page), opened, opener: page.locator('button[data-entry]').last(), close: button(opened, '닫기'),
			next: () => button(opened, '이전 항목').click()
		};
	},
	'애셋의 상세': (page) => {
		const opened = page.getByRole('region', { name: /규칙 90의 반복무늬/ });
		const opener = button(page, '규칙 90의 반복무늬');
		return { path: '/assets', key: 'item', beside: wide(page), opened, opener, close: button(opened, '닫기'), next: () => opener.click() };
	},
	'테마의 크게 보기': (page) => ({
		path: '/themes', key: 'large', opened: stage(page), opener: row(page, NIGHT).locator('[data-expand]'), close: page.locator('#close-stage'),
		next: () => page.getByRole('combobox', { name: '테마 선택' }).selectOption(PAPER)
	})
};

const count = (page: Page) => page.evaluate(() => history.length);
const scroll = (page: Page) => page.evaluate(() => window.scrollY);

async function walk(page: Page, base: string, { path, key, opener, opened, close, beside, next }: Screen) {
	const { pathname } = new URL(base + path);
	const closed = async () => {
		await expect(page).toHaveURL((url) => url.pathname === pathname && !url.searchParams.has(key));
		await expect(opened).toHaveCount(0);
	};
	await page.goto(base + '/decks');
	await page.goto(base + path);
	await opener.scrollIntoViewIfNeeded(OPEN);
	const [before, y] = [await count(page), await scroll(page)];
	await opener.click();
	await expect(opened).toBeVisible(OPEN);
	await expect(page).toHaveURL((url) => url.searchParams.has(key));
	const address = page.url();
	expect(await count(page)).toBe(before + 1);

	await page.goBack();
	await closed();
	await expect(opener).toBeFocused();
	await expect(opener).toBeInViewport();
	if (!beside) expect(Math.abs(await scroll(page) - y)).toBeLessThanOrEqual(1);

	await page.goForward();
	await expect(page).toHaveURL(address);
	await expect(opened).toBeVisible();
	await page.reload();
	await expect(opened).toBeVisible(OPEN);
	await expect(page).toHaveURL(address);
	await page.goBack();
	await closed();
	await expect(opener).toBeVisible();

	// 닫기 단추와 Esc 는 연 기록을 되짚는다. 닫은 목록이 두 번 남지 않아 한 번 더 뒤로 가면 앞 화면이다.
	for (const leave of [() => close.click(), () => page.keyboard.press('Escape')]) {
		await opener.click();
		await expect(opened).toBeVisible();
		expect(await count(page)).toBe(before + 1);
		await next();
		expect(await count(page)).toBe(before + 1);
		await expect(opened).toBeVisible();
		await close.focus();
		await leave();
		await closed();
		expect(await count(page)).toBe(before + 1);
	}
	await page.goBack();
	await expect(page).toHaveURL(base + '/decks');
}

for (const size of SIZES) {
	test.describe(`${size.width}px`, () => {
		test.use({ viewport: size });
		for (const [name, screen] of Object.entries(screens)) {
			test(`뒤로 가기는 ${name}만 닫고 연 자리로 돌아온다`, async ({ page, baseURL }) => {
				await walk(page, baseURL ?? '', screen(page));
			});
		}
	});
}

test('요청의 상세와 작업 공간의 네 화면도 같고, 주소로 바로 연 상세의 닫기는 화면을 떠나지 않는다', async ({ page, library }) => {
	test.setTimeout(240_000);
	const { root } = library.repo;
	await seedRequests(library.repo);
	const { url, output } = await library.start();
	const result = await run(process.execPath, [join(HUB, 'build/hub.js'), '--server', url, 'try', 'paper'], dirname(root));
	expect(result.code, result.output + output()).toBe(0);
	const requests = (width: number): Screen => {
		const rows = page.locator('button[data-request-file]');
		const opened = page.getByRole('region', { name: '요청 내용' });
		return {
			// 좁은 화면에는 닫기 단추가 없고 고른 줄을 다시 누른다.
			path: '/requests', key: 'request', opened, opener: rows.last(), close: width > 720 ? button(opened, '닫기') : rows.first(),
			next: () => rows.first().click()
		};
	};
	for (const size of SIZES) {
		await page.setViewportSize(size);
		await walk(page, url, requests(size.width));
	}
	await page.setViewportSize(SIZES[0]);
	for (const screen of [...Object.values(screens).map((make) => make(page)), requests(SIZES[0].width)]) await walk(page, url + '/w/paper', screen);

	// 상세나 크게 보기를 연 동안 새 세대가 와도, 닫은 뒤 한 번 뒤로 가면 앞 화면이다.
	// 뒤로 간 덱 목록은 새 세대를 듣고 자료를 다시 읽는다. 읽는 도중에 다음 주소로 가면 그 이동이 끊기므로 단계마다 새 탭에서 연다
	const newTab = async () => {
		const tab = await page.context().newPage();
		await tab.setViewportSize(SIZES[0]);
		await tab.goto(url + '/decks');
		return tab;
	};
	const css = join(root, 'themes', PAPER, 'theme.css');
	for (const make of [screens['참고의 상세'], screens['테마의 크게 보기']]) {
		const tab = await newTab();
		const { path, opener, opened, close } = make(tab);
		await tab.goto(url + path);
		await opener.click(OPEN);
		await expect(opened).toBeVisible(OPEN);
		const read = tab.waitForResponse((response) => response.url().includes('__data.json'), OPEN);
		await writeFile(css, (await readFile(css, 'utf8')) + '\n');
		await (await read).finished();
		await close.click();
		await expect(opened).toHaveCount(0);
		await tab.goBack();
		await expect(tab).toHaveURL(url + '/decks');
		await tab.close();
	}

	const tab = await newTab();
	await tab.goto(url + '/library?item=deck-cellular-automata');
	const detail = tab.getByRole('complementary', { name: TITLE });
	await expect(detail).toBeVisible(OPEN);
	const before = await count(tab);
	await button(detail, '닫기').click();
	await expect(tab).toHaveURL(url + '/library');
	await expect(detail).toHaveCount(0);
	expect(await count(tab)).toBe(before);
});
