import { expect, test, type Page, type Route } from '@playwright/test';
import type { DeckWindow } from '../../src/slices/stage/index.ts';

// 발표 중에 허브와 끊겨 다음 슬라이드를 불러오지 못했을 때. 청중 화면은 앞 그림 그대로이고 글을 띄우지 않으며, 발표자 보기의 번호와
// 노트도 그 자리에 머물고 무엇을 할지 알린다. 예제 덱(demo)의 셋째 슬라이드(자리 5)의 장면 코드만 막는다.

declare global {
	interface Window {
		__deck: DeckWindow;
	}
}

const TOKEN = '0123456789abcdef0123456789abcdef';
const WAIT = { timeout: 10_000 };

/** 덱의 구간 번호가 쓰는 장면 코드의 주소. 그 앞 구간도 쓰는 장면이면 막을 수 없다 */
const sceneOf = (page: Page, segment: number): Promise<string> =>
	page.evaluate((index) => {
		const boot = JSON.parse(document.getElementById('ph-boot')?.textContent ?? '') as {
			deck: { segments: { scene: string }[] }; scenes: Record<string, { js: string }>;
		};
		const { segments } = boot.deck;
		const scene = segments[index]?.scene ?? '';
		if (segments.slice(0, index).some((before) => before.scene === scene)) throw new Error('앞 구간도 쓰는 장면이다');
		return boot.scenes[scene]?.js ?? '';
	}, segment);

/** 청중에게 보이는 무대의 글 */
const audience = (stage: Page): Promise<string> => stage.locator('body').innerText();

test('다음 슬라이드를 불러오지 못하면 청중 화면과 번호가 그대로 있고, 발표자 보기가 알리며, 다음을 다시 누르면 이어 간다', async ({ page, context }) => {
	await page.goto(`/decks/demo/present#s=${TOKEN}&at=0`);
	await page.evaluate(() => window.__deck.ready());
	const url = await sceneOf(page, 2);
	let offline = true;
	await context.route(`**${new URL(url, page.url()).pathname}`, (route: Route) => (offline ? route.abort() : route.continue()));
	await page.goto('about:blank');
	await page.goto(`/decks/demo/present#s=${TOKEN}&at=4`);
	// 이웃 구간을 미리 올리지 못해도 서 있는 자리는 그려진다
	await page.evaluate(() => window.__deck.ready().catch(() => undefined));
	const [presenter] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	await presenter.setViewportSize({ width: 1440, height: 900 });
	const place = presenter.locator('.ph-presenter-place-now');
	const status = presenter.getByRole('status');
	await expect(place).toHaveText('2', WAIT);
	await expect(status).toBeEmpty();
	const notes = await presenter.locator('.ph-presenter-notes-body').innerText();
	const before = await audience(page);

	await presenter.keyboard.press('PageDown');
	await expect(status).toHaveText('3번 슬라이드를 불러오지 못했습니다. 청중 화면은 그대로입니다. 다음을 누르면 다시 불러옵니다.', WAIT);
	await expect(place).toHaveText('2');
	expect(await presenter.locator('.ph-presenter-notes-body').innerText()).toBe(notes);
	expect(await audience(page)).toBe(before);
	await expect(page).toHaveURL(/&at=4$/);

	offline = false;
	await presenter.keyboard.press('PageDown');
	await expect(place).toHaveText('3', WAIT);
	await expect(status).toBeEmpty();
	await expect(page).toHaveURL(/&at=5$/);
	expect(await audience(page)).not.toBe(before);
});
