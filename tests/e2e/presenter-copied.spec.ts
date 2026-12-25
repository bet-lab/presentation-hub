import { expect, test } from '@playwright/test';
import type { DeckWindow } from '../../src/slices/stage/index.ts';

// 발표 주소를 같은 브라우저의 다른 탭에 붙여 넣었을 때. 주소에는 세션 토큰이 들어 있지만, 발표자 보기는 원래 화면만 움직이고 두 화면은
// 따로 넘어간다.

declare global {
	interface Window {
		__deck: DeckWindow;
	}
}

const TOKEN = '0123456789abcdef0123456789abcdef';

test('발표 주소를 다른 탭에 붙여 넣어도 발표자 보기는 원래 화면만 보고 움직인다', async ({ page, context }) => {
	await page.goto(`/decks/demo/present#s=${TOKEN}&at=3`);
	await page.evaluate(() => window.__deck.ready());
	const [presenter] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	const place = presenter.locator('.ph-presenter-place-now');
	await expect(place).toHaveText('1');

	const copy = await context.newPage();
	await copy.goto(page.url().replace(/at=\d+$/, 'at=6'));
	await copy.evaluate(() => window.__deck.ready());
	await expect(copy).not.toHaveURL(new RegExp(TOKEN));
	await expect(copy).toHaveURL(/#s=[0-9a-f]{32}&at=6$/);

	// 발표자 보기에 뜬 번호를 모두 적는다. 박동 세 번 동안 원래 화면의 번호뿐이다
	const seen = await presenter.evaluate(async () => {
		const at = new Set<string>();
		const until = performance.now() + 3000;
		while (performance.now() < until) {
			at.add(document.querySelector('.ph-presenter-place-now')?.textContent ?? '');
			await new Promise(requestAnimationFrame);
		}
		return [...at];
	});
	expect(seen).toEqual(['1']);
	await presenter.keyboard.press('PageDown');
	await expect(page).toHaveURL(new RegExp(`#s=${TOKEN}&at=4$`));
	await expect(copy).toHaveURL(/&at=6$/);

	// 다시 불러온 화면은 제 토큰을 지킨다
	await page.reload();
	await page.evaluate(() => window.__deck.ready());
	await expect(presenter.locator('.ph-presenter')).toHaveAttribute('data-link', 'linked');
	await presenter.keyboard.press('PageDown');
	await expect(page).toHaveURL(new RegExp(`#s=${TOKEN}&at=5$`));
});
