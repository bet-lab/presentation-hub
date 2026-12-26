import { expect, test } from '@playwright/test';

// 긴 노트 읽기. 칸을 넘으면 더 읽기 단추가 나오고, Shift+방향키로 내려 읽으며, 글자 크기는 창을 다시 열어도 남는다.
// 예제 덱의 노트는 짧아 발표자 보기 문서의 노트만 긴 글로 바꿔 받는다.

const TOKEN = '0123456789abcdef0123456789abcdef';
const LONG = Array.from({ length: 24 }, (_, i) => `${i + 1}번째 문단. 이 줄은 발표자가 읽을 노트다.`).join('\n\n');

test('칸을 넘는 노트를 키와 단추로 내려 읽고, 글자 크기를 기억한다. 덱은 넘어가지 않는다', async ({ page, context }) => {
	await context.route('**/decks/demo/presenter', async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, body: (await response.text()).replace(/"notes":"[^"]*"/g, `"notes":${JSON.stringify(LONG)}`) });
	});
	await page.goto(`/decks/demo/present#s=${TOKEN}&at=1`);
	const presenter = await context.newPage();
	await presenter.setViewportSize({ width: 1100, height: 760 });
	await presenter.goto(`/decks/demo/presenter#presenter&s=${TOKEN}`);
	await expect(presenter.locator('.ph-presenter')).toHaveAttribute('data-link', 'linked');

	const body = presenter.locator('.ph-presenter-notes-body');
	const more = presenter.getByRole('button', { name: /더 읽기/ });
	const top = (): Promise<number> => body.evaluate((el) => el.scrollTop);
	const size = (): Promise<number> => body.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
	await expect(more).toBeVisible();
	await presenter.keyboard.press('Shift+ArrowDown');
	const once = await top();
	expect(once).toBeGreaterThan(200);
	await more.click();
	expect(await top()).toBeGreaterThan(once);
	for (let i = 0; i < 12; i++) await presenter.keyboard.press('Shift+ArrowDown');
	await expect(more).toBeHidden();
	await presenter.keyboard.press('Shift+ArrowUp');
	await expect(more).toBeVisible();

	const usual = await size();
	await presenter.keyboard.press('+');
	await presenter.getByRole('button', { name: '노트 글자 크게' }).click();
	const larger = await size();
	expect(larger).toBeGreaterThan(usual * 1.3);
	await presenter.reload();
	await expect(presenter.locator('.ph-presenter')).toHaveAttribute('data-link', 'linked');
	expect(await size()).toBe(larger);
	await expect(page).toHaveURL(/&at=1$/);
});
