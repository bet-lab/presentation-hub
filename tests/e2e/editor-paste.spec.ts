import { expect, type Locator, type Page } from '@playwright/test';
import { button, select, test } from '../helpers/editor-controls.ts';

test.use({ viewport: { width: 1440, height: 900 }, actionTimeout: 10_000 });
test.setTimeout(180_000);

test.beforeEach(async ({ page, controls }) => {
	await controls.open((deck) => {
		const points = deck.segments.find((row) => row.id === 'rule-30');
		if (!points) throw new Error('요점 목록이 든 슬라이드가 없다');
		points.props.points = ['첫 문장', '둘째 문장'];
		deck.segments = [
			{ id: 'grid', scene: 'table', sceneVersion: 1, seed: 1, props: {
				title: '계절별 기록', columns: ['구분', '계절'], rows: [['구분', '봄']], focusRow: 0, focusColumn: 0, caption: ''
			}, beats: [] },
			{ id: 'plot', scene: 'chart', sceneVersion: 4, seed: 2, props: {
				title: '측정값', form: 'bar', categories: ['봄', '가을'], series: ['값'], values: [[13, 21]],
				showValues: false, focus: 0, xName: '', yName: '', unit: '', yNamePlace: 'auto', legendPlace: 'top'
			}, beats: [] }, points
		];
	});
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin });
});

async function paste(field: Locator, text: string, range?: [number, number]) {
	await field.focus();
	if (range) await field.evaluate((node: HTMLTextAreaElement, [a, b]) => node.setSelectionRange(a, b), range);
	else await field.selectText();
	await field.page().evaluate((text) => navigator.clipboard.writeText(text), text);
	await field.press('ControlOrMeta+v');
}

async function rich(field: Locator, plain: string, markup: string) {
	await field.focus();
	await field.page().evaluate(async ([text, table]) => navigator.clipboard.write([new ClipboardItem({
		'text/plain': new Blob([text], { type: 'text/plain' }),
		'text/html': new Blob([table], { type: 'text/html' })
	})]), [plain, markup]);
	await field.press('ControlOrMeta+v');
}

async function copyTable(page: Page) {
	const source = await page.context().newPage();
	try {
		await source.setContent('<p>앞 문단</p><table><tr><th>월</th><th>값</th></tr><tr><td>1월</td><td>1,200</td></tr>' +
			'<tr><td>서울<br>본부</td><td>5</td></tr></table>');
		await source.locator('table').evaluate((node) => {
			const range = document.createRange();
			range.selectNode(node);
			window.getSelection()?.addRange(range);
		});
		await source.keyboard.press('ControlOrMeta+c');
	} finally {
		await source.close();
		await page.bringToFront();
	}
}

const combine = (page: Page) => button(page, '한 칸에 모두 넣기');
const items = (page: Page) => page.locator('[data-list-name="points"] textarea');

test('웹 표 전체를 복사해 줄바꿈과 행을 지키고 저장과 되돌리기 뒤 새 탭에서 읽는다', async ({ page, controls }) => {
	await copyTable(page);
	expect(await page.evaluate(async () => (await navigator.clipboard.read())[0].types)).toContain('text/html');
	const cell = page.locator('[data-at="/rows/0/0"]');
	await controls.roundTrip('setProps', async () => {
		await cell.focus();
		await cell.press('ControlOrMeta+v');
		await expect(cell).toHaveValue('월');
		await expect(cell).toBeFocused();
		await expect(page.getByRole('status').filter({ hasText: '6칸을 채웠습니다.' })).toHaveCount(1);
	}, async (tab, deck, changed) => {
		expect(deck.segments[0].props.rows).toEqual(changed ? [['월', '값'], ['1월', '1,200'], ['서울\n본부', '5']] : [['구분', '봄']]);
		await expect(tab.locator('[data-at="/rows/0/0"]')).toHaveValue(changed ? '월' : '구분');
	});
});

test('여러 줄이 든 표 칸에서도 행과 열을 나눈다', async ({ page }) => {
	const cell = page.locator('[data-at="/rows/0/0"]');
	await cell.fill('서울\n본부');
	await cell.press('ControlOrMeta+Enter');
	await expect(cell).toHaveAttribute('rows', '2');
	await paste(cell, '가\n나', [2, 3]);
	await expect(cell).toHaveValue('서울가\n나본부');
	await expect(combine(page)).toHaveCount(0);
	await cell.press('ControlOrMeta+Enter');
	await paste(cell, '인천\t여름\n대구\t겨울');
	await expect(cell).toHaveValue('인천');
	await expect(page.locator('[data-at="/rows/0/1"]')).toHaveValue('여름');
	await expect(cell).toBeFocused();
	await cell.press('ControlOrMeta+z');
	await expect(cell).toHaveValue('서울가\n나본부');
});

test('표와 차트의 칸을 나누고 한 번에 되돌린다', async ({ page }) => {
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
	await number.blur();
	await expect(number).toHaveAttribute('aria-invalid', 'false');
	await paste(number, '1,200\t−12%');
	await expect(number).toHaveValue('1200');
	await page.getByRole('combobox', { name: '값 순서' }).last().click();
	await page.getByRole('option', { name: '2. -12' }).click();
	await expect(number).toHaveValue('-12');
	await undo.click();
	await expect(number).toHaveValue('21');
	await expect(undo).toBeDisabled();

	await paste(number, '30\n40');
	await expect(page.getByText(/2행 1열/)).toBeVisible();
	await expect(number).toHaveValue('21');
	await expect(undo).toBeDisabled();
	await paste(number, '1\t2\t3');
	await expect(page.getByRole('status').filter({ hasText: '범주가 2개라 3번째 값부터는 차트에 보이지 않습니다.' })).toBeVisible();
	await undo.click();
	await expect(undo).toBeDisabled();
});

test('한 칸은 커서와 선택을 따르고 따옴표로 시작하는 글과 쓰던 글을 보존한다', async ({ page }) => {
	await select(page, 'rule-30');
	const first = items(page).first();
	await paste(first, '한 줄');
	await expect(first).toHaveValue('한 줄');
	await expect(button(page, '되돌리기')).toBeDisabled();
	await first.press('Escape');
	await expect(first).toHaveValue('첫 문장');
	await paste(first, '값\r\n', [4, 4]);
	await expect(first).toHaveValue('첫 문장값');
	await expect(first).toBeFocused();
	await expect(combine(page)).toHaveCount(0);
	await paste(first, '새\n', [2, 4]);
	await expect(first).toHaveValue('첫 새값');
	await first.press('Escape');
	await first.fill('첫 문장덧');
	await paste(first, '"봄" 소식\n"여름', [1, 4]);
	await expect(first).toHaveValue('첫"봄" 소식');
	await expect(items(page).nth(1)).toHaveValue('"여름덧');
	await expect(items(page).last()).toHaveValue('둘째 문장');
	await combine(page).click();
	await expect(first).toHaveValue('첫"봄" 소식\n"여름덧');
	await expect(first).toBeFocused();
	await button(page, '되돌리기').click();
	await expect(first).toHaveValue('첫 문장덧');
});

test('글 목록은 다음 문장을 밀고 표는 겹쳐 쓴다. 합칠 때는 처음 고른 글만 바꾼다', async ({ page }) => {
	await select(page, 'rule-30');
	const list = items(page);
	const first = list.first();
	// 같은 표를 붙여 바뀐 항목이 없어도 합칠 수 있다.
	await paste(first, '첫 문장\t둘째 문장');
	await expect(button(page, '되돌리기')).toBeDisabled();
	await combine(page).click();
	await expect(first).toHaveValue('첫 문장 둘째 문장');
	await button(page, '되돌리기').click();
	await expect(button(page, '되돌리기')).toBeDisabled();
	await paste(first, '봄\n여름\n가을', [1, 2]);
	await expect(list).toHaveCount(4);
	await expect(first).toHaveValue('첫봄');
	await expect(list.nth(1)).toHaveValue('여름');
	await expect(list.nth(2)).toHaveValue('가을문장');
	await expect(list.last()).toHaveValue('둘째 문장');
	await expect(first).toBeFocused();
	await combine(page).click();
	await expect(list).toHaveCount(2);
	await expect(first).toHaveValue('첫봄\n여름\n가을문장');
	await expect(first).toBeFocused();
	await expect(combine(page)).toHaveCount(0);
	await first.press('ControlOrMeta+z');
	await expect(first).toHaveValue('첫 문장');
	await expect(button(page, '되돌리기')).toBeDisabled();
	await paste(first, '"서울\n본부"\t봄\r\n부산\t가을\r\n', [1, 2]);
	await expect(list.nth(1)).toHaveValue('봄');
	await combine(page).click();
	await expect(first).toHaveValue('첫서울\n본부 봄\n부산 가을문장');
	await expect(first).toBeFocused();
	await button(page, '되돌리기').click();
	await button(page, '다시 실행').click();
	await expect(first).toHaveValue('첫서울\n본부 봄\n부산 가을문장');
	await paste(first, '서울\n부산');
	await expect(first).toHaveValue('서울\n부산');
	await expect(list).toHaveCount(2);
	await expect(combine(page)).toHaveCount(0);
});

test('같은 표를 HTML과 탭으로 붙이면 같은 칸을 채우고, 웹 표 한 열도 다음 항목을 덮는다', async ({ page }) => {
	const first = page.locator('[data-at="/rows/0/0"]');
	const raw = '\n월\t값\n서울\n본부\t5\n';
	const html = '<table><tr><th>월</th><th>값</th></tr><tr><td><p>서울</p><p>본부</p></td><td>5</td></tr></table>';
	for (const format of ['html', 'plain']) {
		if (format === 'html') await rich(first, raw, html);
		else await paste(first, '\n월\t값\r\n"서울\n본부"\t5\r\n');
		await expect(first).toHaveValue('월');
		await expect(first).toBeFocused();
		await page.getByRole('combobox', { name: '칸 순서' }).click();
		await page.getByRole('option', { name: '2. 칸 2개' }).click();
		await expect(page.locator('[data-at="/rows/1/0"]')).toHaveValue('서울\n본부');
		await expect(page.locator('[data-at="/rows/1/1"]')).toHaveValue('5');
		const order = page.getByRole('combobox', { name: '칸 순서' });
		await order.click();
		await page.getByRole('option', { name: '1. 칸 2개' }).click();
		await expect(first).toBeVisible();
		await expect(order).toBeFocused();
		await button(page, '되돌리기').click();
	}
	await select(page, 'rule-30');
	await rich(items(page).first(), '봄\n여름', '<table><tr><td>봄</td></tr><tr><td>여름</td></tr></table>');
	await expect(items(page)).toHaveCount(2);
	await expect(items(page).last()).toHaveValue('여름');
});

test('엑셀의 열 너비용 행을 빼고 칸 안의 줄바꿈과 접은 글을 구별한다', async ({ page }) => {
	const first = page.locator('[data-at="/rows/0/0"]');
	const second = page.locator('[data-at="/rows/0/1"]');
	await rich(first, '"서울\n본부"\tEmbedding Module', '<table><tr><td>서울<br>\r\n    본부</td><td>Embedding\n  Module</td></tr></table>');
	await expect.soft(first).toHaveValue('서울\n본부');
	await expect.soft(second).toHaveValue('Embedding Module');
	await select(page, 'plot');
	const number = page.locator('[data-number="values"]');
	await rich(number, '30\t40', '<table><tr><td>30</td><td>40</td></tr><tr height=0 style="display:none"><td></td><td></td></tr></table>');
	await expect.soft(number).toHaveValue('30');
	await page.getByRole('combobox', { name: '값 순서' }).last().click();
	await expect(page.getByRole('option', { name: '2. 40' })).toBeVisible();
});

test('글 목록에 문단을 붙이면 사이의 빈 줄을 건너뛴다', async ({ page }) => {
	await select(page, 'rule-30');
	const list = items(page);
	await rich(list.first(), '봄\n\n여름\n \n가을', '<p>봄</p><p>여름</p><p>가을</p>');
	await expect(list).toHaveCount(4);
	await expect(list.nth(1)).toHaveValue('여름');
	await expect(list.nth(2)).toHaveValue('가을');
	await expect(list.last()).toHaveValue('둘째 문장');
});
