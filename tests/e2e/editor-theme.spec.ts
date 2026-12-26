/** 테마 상태 알림과 선택 목록, 기존 덱의 그림이 서로 다른 규칙을 지키는지 확인한다. */
import { expect, type Page } from '@playwright/test';
import { stage, test } from '../helpers/editor-controls.ts';
import { NIGHT, PAPER } from '../helpers/theme-e2e.ts';

test.use({ viewport: { width: 1440, height: 900 }, video: 'on', actionTimeout: 10_000 });
test.setTimeout(180_000);

/** 다른 사용자의 실제 조건부 저장으로 열린 편집기에 알림을 일으킨다. */
async function status(page: Page, id: string, value: 'retired' | 'adopted') {
	const origin = new URL(page.url()).origin;
	const url = origin + '/api/themes/' + id;
	const current = await page.request.get(url);
	expect(current.status()).toBe(200);
	// 라이브에 저장하면 모든 장면을 다시 그려 검사한다. 화면 조작의 시한 10초를 쓰지 않는다.
	const saved = await page.request.put(url, {
		headers: { origin, 'if-match': current.headers().etag }, data: { status: value }, timeout: 90_000
	});
	expect(saved.status(), await saved.text()).toBe(204);
}

/** 덱에 이미 쓰는 은퇴 테마도 이름과 그림은 유지된다. */
async function settings(page: Page) {
	await page.locator('[data-inspector]').getByText('덱 설정', { exact: true }).click();
	const field = page.locator('[data-field="theme"]');
	await expect(field).toBeEnabled();
	return field;
}

test('채택·후보 순서와 상태 변경을 반영하고 은퇴한 원래 테마까지 되돌린다', async ({ page, controls }) => {
	await controls.open((deck) => { deck.theme = PAPER; });
	const theme = await settings(page);
	await expect(theme).toHaveText('종이 색인 · 후보');
	await status(page, PAPER, 'adopted');
	await expect(theme).toHaveText('종이 색인', { timeout: 45_000 });
	await theme.click();
	await expect(page.getByRole('option')).toHaveText(['default', '종이 색인', '밤의 시야 · 후보']);
	await page.keyboard.press('Escape');
	await status(page, PAPER, 'retired');
	await expect(theme).toHaveText('종이 색인 · 사용 안 함', { timeout: 45_000 });
	await expect(stage(page)).toHaveAttribute('data-theme', PAPER);
	await controls.unchanged();
	await controls.roundTrip('setDeck', async () => {
		await theme.click();
		await expect(page.getByRole('option')).toHaveText(['default', '밤의 시야 · 후보']);
		await page.getByRole('option', { name: '밤의 시야 · 후보' }).click();
	}, async (tab, deck, changed) => {
		const expected = changed ? NIGHT : PAPER;
		expect(deck.theme).toBe(expected);
		await expect(await settings(tab)).toHaveText(changed ? '밤의 시야 · 후보' : '종이 색인 · 사용 안 함');
		await expect(stage(tab)).toHaveAttribute('data-theme', expected);
		const talk = await controls.present(4);
		await expect(talk.locator('.ph-stage:not([inert]) .ph-theme')).toHaveAttribute('data-theme', expected);
		await talk.close();
	});
});
