import { expect, type Locator } from '@playwright/test';
import { button, select, test } from '../helpers/editor-controls.ts';

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.setTimeout(180_000);

test('클립보드의 표와 수, 글 목록을 나눠 붙이고 한 번에 되돌린다', async ({ page, controls }) => {
	await controls.open((deck) => {
		const points = deck.segments.find((row) => row.id === 'rule-30');
		if (!points) throw new Error('요점 목록이 든 슬라이드가 없다');
		points.props.points = ['첫 문장', '둘째 문장'];
		deck.segments = [
			{ id: 'grid', scene: 'table', sceneVersion: 1, seed: 1, beats: [], props: {
				title: '계절별 기록', columns: ['구분', '계절'], rows: [['구분', '봄']], focusRow: 0, focusColumn: 0, caption: ''
			} },
			{ id: 'plot', scene: 'chart', sceneVersion: 4, seed: 2, beats: [], props: {
				title: '측정값', form: 'bar', categories: ['봄', '가을'], series: ['값'], values: [[13, 21]],
				showValues: false, focus: 0, xName: '', yName: '', unit: '', yNamePlace: 'auto', legendPlace: 'top'
			} }, points
		];
	});
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
	async function paste(field: Locator, text: string) {
		await field.focus();
		await field.selectText();
		await page.evaluate((text) => navigator.clipboard.writeText(text), text);
		await field.press('ControlOrMeta+v');
	}
	const undo = button(page, '되돌리기');
	const cell = page.locator('[data-at="/rows/0/1"]');
	await paste(cell, '여름\t가을\r\n"서울\n부산"\t\r\n');
	await expect(cell).toHaveValue('여름');
	await expect(page.locator('[data-at="/rows/0/2"]')).toHaveValue('가을');
	await page.getByRole('combobox', { name: '칸 순서' }).click();
	await page.getByRole('option', { name: '2. 칸 3개' }).click();
	await expect(page.locator('[data-at="/rows/1/1"]')).toHaveValue('서울\n부산');
	await expect(page.locator('[data-at="/rows/1/2"]')).toHaveValue('');
	await undo.click();
	await expect(cell).toHaveValue('봄');
	await expect(undo).toBeDisabled();

	await select(page, 'plot');
	const number = page.locator('[data-number="values"]');
	await paste(number, '1,200\t오류');
	await expect(page.getByText(/1행 2열/)).toBeVisible();
	await expect(number).toHaveValue('13');
	await expect(undo).toBeDisabled();
	await paste(number, '1,200\t−12%');
	await expect(number).toHaveValue('1200');
	await page.getByRole('combobox', { name: '값 순서' }).last().click();
	await page.getByRole('option', { name: '2. -12' }).click();
	await expect(number).toHaveValue('-12');
	await undo.click();
	await expect(number).toHaveValue('21');
	await expect(undo).toBeDisabled();

	await select(page, 'rule-30');
	const items = page.locator('[data-list-name="points"] textarea');
	await paste(items.first(), '한 줄');
	await expect(items.first()).toHaveValue('한 줄');
	await expect(undo).toBeDisabled();
	await items.first().press('Escape');
	await expect(items.first()).toHaveValue('첫 문장');
	// 이미 같은 글이 들어 있어도 한 칸으로 바꿀 수 있다.
	await paste(items.first(), '첫 문장\n둘째 문장');
	await expect(undo).toBeDisabled();
	await button(page, '한 칸에 모두 넣기').click();
	await expect(items.first()).toHaveValue('첫 문장\n둘째 문장');
	await undo.click();
	await expect(undo).toBeDisabled();
	await paste(items.first(), '봄\n여름\n가을');
	await expect(items).toHaveCount(3);
	await expect(items.nth(1)).toHaveValue('여름');
	await button(page, '한 칸에 모두 넣기').click();
	await expect(items).toHaveCount(2);
	await expect(items.first()).toHaveValue('봄\n여름\n가을');
	await expect(items.last()).toHaveValue('둘째 문장');
	await expect(button(page, '한 칸에 모두 넣기')).toHaveCount(0);
	await undo.click();
	await expect(items.first()).toHaveValue('첫 문장');
	await expect(undo).toBeDisabled();
	await button(page, '다시 실행').click();
	await paste(items.first(), '서울\n부산');
	await expect(items.first()).toHaveValue('서울\n부산');
	await expect(items).toHaveCount(2);
	await expect(button(page, '한 칸에 모두 넣기')).toHaveCount(0);
});
