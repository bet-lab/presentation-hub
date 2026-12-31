/** 실제 요청 그림 위의 클릭·끌기, 화면의 이름과 공용 요청 파일을 함께 확인한다. */
import { expect, type Locator, type Page } from '@playwright/test';
import { gitIn } from '../helpers/content-repo.ts';
import { button, clipboard, DECK, detail, experiment, FOURTH, test } from '../helpers/library-e2e.ts';
import { choose, NIGHT, PAPER, review, WAIT } from '../helpers/theme-e2e.ts';

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ timeout: 180_000 });
const ready = { timeout: WAIT };
const field = (page: Page) => page.getByRole('textbox', { name: '요청 글', exact: true });

/** 창의 확대가 끝난 크기로 한 프레임 그린 뒤 물체의 가운데를 입력 면 기준으로 구한다. */
async function center(input: Locator, element: Locator) {
	await expect(input).toBeVisible(ready);
	await expect(element).toBeVisible(ready);
	await input.evaluate(async (surface) => {
		const dialog = surface.closest('[role="dialog"]');
		if (!dialog) return;
		await Promise.allSettled(dialog.getAnimations().map((motion) => motion.finished));
		await new Promise<number>((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
	});
	const [surface, object] = await Promise.all([input.boundingBox(), element.boundingBox()]);
	if (!surface || !object) throw new Error('그림 또는 대상이 보이지 않는다.');
	return { x: object.x + object.width / 2 - surface.x, y: object.y + object.height / 2 - surface.y };
}

/** 프레임 안에서 실제로 그린 물체를 찾아 허브 덮개를 통해 누른다. */
async function pickObject(page: Page, selector: string, label: string) {
	const board = page.locator('[data-request-picture]');
	const input = board.locator('[data-picture-input]');
	const position = await center(input, board.frameLocator('iframe').locator(selector));
	await input.hover({ position });
	await expect(board.locator('[data-picture-hover]')).toContainText(label);
	await input.click({ position });
	const row = board.locator('[data-focus-row="1"]');
	const choices = board.locator('[data-picture-choices]');
	await expect(row.or(choices)).toBeVisible();
	if (await choices.isVisible()) {
		await expect(board.getByRole('button', { name: '대상 확인 중' })).toBeDisabled();
		await choices.locator('[data-picture-candidate]').filter({ hasText: label }).click();
	}
	await expect(row).toContainText(label);
	await expect(board.locator('[data-picture-mark="1"]')).toBeVisible();
}

/** 본문에는 사용자가 적은 글과 번호만 들어간다. 선택한 물체와 영역은 대상에 넣고 실제 커밋에서 꺼내 확인한다. */
async function saved(page: Page, root: string) {
	const response = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/requests'), { timeout: 90_000 });
	await button(page, '요청 남기기').click();
	const posted = await response;
	expect(posted.status(), await posted.text()).toBe(201);
	const result = await posted.json();
	const raw = await gitIn(root)('show', 'HEAD:library/requests/' + result.id + '.json');
	expect(JSON.parse(raw)).toEqual(result);
	expect(posted.request().postDataJSON()).toEqual({ deck: null, target: result.target, text: result.text });
	await expect(page.locator('[data-request-picture]')).toHaveCount(0);
	return result;
}

/** 표면 비율을 기준으로 끌어 이미지 주변의 빈 곳은 영역에 들지 않는지 확인한다. */
async function drag(page: Page, input: Locator) {
	await input.scrollIntoViewIfNeeded();
	const box = await input.boundingBox();
	if (!box) throw new Error('그림이 없다.');
	await page.mouse.move(box.x + box.width / 4, box.y + box.height / 4);
	await page.mouse.down();
	await page.mouse.move(box.x + box.width * 3 / 4, box.y + box.height / 2, { steps: 5 });
	await page.mouse.up();
}

test('공용 컴포넌트의 SVG 막대와 테마의 실제 표지 글을 서로 다른 범위로 남긴다', async ({ page, library }) => {
	const { url, root } = await experiment(await library.start(), library.repo, 'points');
	await page.goto(url + '/scenes?scene=chart');
	const start = page.locator('[data-point-request]');
	await expect(start).toBeVisible(ready);
	await start.press('Shift+r');
	await expect(page.locator('[data-request-picture]')).toHaveCount(0);
	// 한글 입력 상태에서 R 자리를 누른 키. Playwright 의 키보드는 key 를 code 와 따로 정하지 못한다
	await start.focus();
	const hangul = await page.context().newCDPSession(page);
	await hangul.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'ㄱ', code: 'KeyR', windowsVirtualKeyCode: 82 });
	await hangul.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ㄱ', code: 'KeyR', windowsVirtualKeyCode: 82 });
	await expect(page.getByRole('dialog')).toContainText('모든 덱에 반영됩니다.');
	await pickObject(page, '[data-object-from="/values/0/0"]', '한 칸에서 시작 · 규칙 30 · 26.1');
	const row = page.locator('[data-focus-row="1"]');
	await expect(row.getByRole('button', { name: /① 막대.*한 칸에서 시작 · 규칙 30 · 26.1/ })).toBeVisible();
	await expect(row.locator('[data-pin-object-data]')).toBeHidden();
	await button(page, '① 자료 보기').click();
	await expect(row.locator('[data-pin-object-data]')).toBeVisible();
	await expect(row.locator('[data-pin-object-data]')).toContainText('props/values/0/0');
	await button(page, '① 자료 접기').click();
	await expect(row.locator('[data-pin-object-data]')).toBeHidden();
	await page.setViewportSize({ width: 390, height: 844 });
	await expect(button(page.getByRole('dialog'), '요청 남기기')).toBeInViewport({ ratio: 1 });
	await expect(button(page.getByRole('dialog'), '취소')).toBeInViewport({ ratio: 1 });
	await page.setViewportSize({ width: 1440, height: 900 });
	await field(page).press('End');
	await page.keyboard.insertText(' 색을 연하게');
	await button(page, '한 덱의 한 장').click();
	await expect(button(page, '요청 남기기')).toHaveCount(0);
	await button(page, '공용 컴포넌트').click();
	await expect(field(page)).toHaveValue('① 색을 연하게');
	const chart = await saved(page, root);
	expect(chart).toMatchObject({ text: '① 색을 연하게', target: { scene: 'chart', focus: {
		scene: 'chart', progress: 0, canvas: { w: 1280, h: 720 }, marks: [{ n: 1, object: { from: '/values/0/0', data: { 값: '26.1' } } }]
	} } });

	const theme = url + '/themes?theme=' + NIGHT + '&large=1&stop=0';
	await page.goto(theme);
	await expect(review(page, NIGHT).locator('[data-fold]')).toHaveAttribute('aria-expanded', 'false', ready);
	await start.click(ready);
	await pickObject(page, 'h1:visible', '점으로 그리는 삼각수');
	const description = page.getByRole('dialog').locator('[data-slot=dialog-description]');
	await expect(description).toContainText('공용 테마 · 밤의 시야');
	await expect(description).toContainText('이 테마를 쓰는 모든 덱에 반영됩니다.');
	await expect(description).not.toContainText('theme:');
	const title = page.locator('[data-picture-mark="1"]');
	for (const [width, height] of [[390, 844], [1440, 900]]) {
		await page.setViewportSize({ width, height });
		const [mark, frame, number] = await Promise.all([
			title.boundingBox(), title.locator('[data-picture-text-frame]').boundingBox(), title.locator('[data-mark-number]').boundingBox()
		]);
		if (!mark || !frame || !number) throw new Error('선택한 글의 둘레와 번호가 보여야 합니다.');
		// 2px 선이 글 상자 안에 들어오지 않고 왼쪽 번호도 선과 떨어져 있어야 한다.
		expect(Math.min(mark.x - frame.x, mark.y - frame.y,
			frame.x + frame.width - mark.x - mark.width, frame.y + frame.height - mark.y - mark.height)).toBeGreaterThan(2);
		expect(frame.x - number.x - number.width).toBeGreaterThan(0);
	}
	await field(page).press('End');
	await page.keyboard.insertText(' 제목 크기를 키워 줘.');
	const cover = await saved(page, root);
	expect(cover).toMatchObject({ text: '① 제목 크기를 키워 줘.', target: { theme: NIGHT, focus: {
		picture: expect.stringMatching(/^theme::0:/), marks: [{ n: 1, object: { from: '/title' } }]
	} } });
	await expect(review(page, NIGHT).locator('[data-fold]')).toHaveAttribute('aria-expanded', 'true');
	await expect(button(page.locator('#request-' + cover.id), '이 요청만 복사')).toBeInViewport({ ratio: 1 });
	await page.goto(theme.replace('stop=0', 'stop=1') + '&request=' + cover.id + '&mark=1');
	await expect(page.getByRole('dialog')).toContainText('표시했던 그림과 현재 그림이 다릅니다.', ready);
	await expect(page.locator('[data-picture-mark]')).toHaveCount(0);
	const staleMark = page.locator('[data-focus-row="1"] [aria-pressed]');
	await expect(staleMark).toBeDisabled();
	await expect(staleMark).toHaveAttribute('aria-pressed', 'false');
});

test('영어 16:10 견본에 남긴 요청을 요청 화면에서 다시 열면 같은 견본에 표시가 남는다', async ({ page, library }) => {
	const { url, root } = await experiment(await library.start(), library.repo, 'specimens');
	await page.goto(url + '/themes?large=1&stop=11&lang=en&height=800&theme=' + PAPER);
	await page.locator('[data-point-request]').click(ready);
	await pickObject(page, '.ph-stage:not([inert]) h2', 'Rows and dots');
	await field(page).press('End');
	await page.keyboard.insertText(' 제목을 줄여 줘.');
	const left = await saved(page, root);
	expect(left).toMatchObject({ target: { theme: PAPER, focus: { picture: expect.stringMatching(/^theme::11:.*:en$/), canvas: { w: 1280, h: 800 } } } });
	await page.goto(url + '/requests?request=' + left.id);
	const link = page.getByRole('region', { name: '요청 내용' }).locator('a[href*="mark=1"]').first();
	await expect(link).toHaveAttribute('href', /stop=11&lang=en&height=800/, ready);
	await link.click();
	const board = page.locator('[data-request-picture]');
	await expect(board.locator('[data-picture-mark="1"]')).toBeVisible(ready);
	await expect(board.frameLocator('iframe').locator('.ph-stage:not([inert]) h2')).toHaveText('Rows and dots');
	await expect(page.getByRole('dialog')).not.toContainText('표시했던 그림과 현재 그림이 다릅니다.');
});

test('낮은 데스크톱 격자에서 가리켜 저장한 요청과 복사 단추를 함께 보여 준다', async ({ page, library }) => {
	await page.setViewportSize({ width: 1366, height: 650 });
	const { url, root } = await experiment(await library.start(), library.repo, 'point-grid');
	await page.goto(url + '/themes?theme=' + NIGHT);
	await expect(button(page, '격자')).toHaveAttribute('aria-pressed', 'true', ready);
	const fold = review(page, NIGHT).locator('[data-fold]');
	await expect(fold).toHaveAttribute('aria-expanded', 'false', ready);
	const point = page.locator('[data-point-request]');
	const dock = page.locator('.docked');
	const scrollTop = () => dock.evaluate((element) => element.scrollTop);

	// 접힌 상태로 한 번, 펼친 상태로 한 번 남긴 뒤 휠로 판정 칸 처음까지 돌아간다.
	for (const text of [' 제목을 키워 주세요.', ' 제목을 밝게 해 주세요.']) {
		await point.click(ready);
		const board = page.locator('[data-request-picture]');
		const input = board.locator('[data-picture-input]');
		await center(input, board.frameLocator('iframe').locator('h1:visible'));
		await drag(page, input);
		await expect(field(page)).toHaveValue('①');
		await field(page).press('End');
		await page.keyboard.insertText(text);
		const request = await saved(page, root);
		expect(request).toMatchObject({ text: '①' + text, target: { theme: NIGHT, focus: { marks: [{ n: 1, region: { w: expect.any(Number) } }] } } });
		await expect(point).toBeFocused();
		await expect(fold).toHaveAttribute('aria-expanded', 'true');
		const article = page.locator('#request-' + request.id);
		const copy = button(article, '이 요청만 복사');
		await expect(article.getByText('요청을 저장했습니다')).toBeInViewport({ ratio: 1 });
		await expect(copy).toBeInViewport({ ratio: 1 });
		const bounds = await copy.boundingBox();
		if (!bounds) throw new Error('복사 단추가 보이지 않습니다.');
		await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
		await page.mouse.wheel(0, -500);
		await expect.poll(scrollTop).toBe(0);
		await expect(fold).toBeInViewport({ ratio: 1 });
	}
});

test('원래 쪽에 글과 영역을 저장하고, 상세에서는 번호 하나와 전체 위치를 번갈아 본다', async ({ page, library }) => {
	const hub = await library.start();
	await page.goto(hub.url + FOURTH);
	const point = page.locator('[data-point-request]');
	await point.click(ready);
	const dialog = page.getByRole('dialog');
	await expect(dialog).toHaveAttribute('aria-modal', 'true');
	await expect(dialog.locator('[data-slot=dialog-description]')).toContainText('발표 자료 · 한 칸에서 시작하는 무늬 4쪽');
	await expect(dialog).not.toContainText('item:');
	await expect(page.locator('[data-reference-request]').filter({ has: point })).toHaveJSProperty('inert', true);
	await dialog.getByRole('button', { name: '이런 슬라이드 만들기', exact: true }).click();
	const picker = page.locator('[data-picture-input]');
	await expect(picker).toBeVisible(ready);
	await field(page).focus();
	const keyboard = await page.context().newCDPSession(page);
	await keyboard.send('Input.imeSetComposition', { text: '글', selectionStart: 1, selectionEnd: 1 });
	await expect(dialog.locator('button[type=submit]')).toBeDisabled();
	await picker.click();
	await expect(field(page)).toHaveValue('글①');
	await page.keyboard.press('ControlOrMeta+z');
	await expect(field(page)).toHaveValue('글');
	await expect(page.locator('[data-picture-mark]')).toHaveCount(0);
	await keyboard.detach();
	await field(page).fill('이 글 옆');
	await field(page).evaluate((input: HTMLTextAreaElement) => input.setSelectionRange(1, 1));
	await drag(page, picker);
	await expect(field(page)).toHaveValue('이① 글 옆');
	await expect(page.locator('[data-focus-row]')).toContainText('영역만 표시');
	await picker.click();
	await expect(field(page)).toHaveValue('이①② 글 옆');
	await button(page, '② 빼기').click();
	await expect(field(page)).toHaveValue('이① 글 옆');
	await page.keyboard.press('Escape');
	await expect(point).toBeFocused();
	const piece = detail(page).getByRole('combobox', { name: '대상' });
	await piece.selectOption('chart');
	await point.click();
	await expect(field(page)).toHaveValue('');
	await expect(page.locator('[data-picture-mark]')).toHaveCount(0);
	await page.keyboard.press('Escape');
	await piece.selectOption('page-4');
	await point.click();
	await expect(field(page)).toHaveValue('이① 글 옆');
	await expect(page.locator('[data-picture-mark="1"]')).toBeVisible();
	await field(page).press('End');
	await picker.click();
	await expect(field(page)).toHaveValue('이① 글 옆②');
	await expect(dialog.locator('[data-picture-mark]')).toHaveCount(2);
	const { target, text, id } = await saved(page, library.repo.root);
	expect(text).toBe('이런 슬라이드를 만들어 주세요.\n이① 글 옆②');
	expect(target).toMatchObject({ item: DECK, piece: 'page-4', focus: { canvas: { w: 1, h: 1 }, picture: expect.stringMatching(/^page:4:/) } });
	expect(target.focus.marks).toMatchObject([{ n: 1, region: {
		x: expect.closeTo(0.25, 2), y: expect.closeTo(0.25, 2), w: expect.closeTo(0.5, 2), h: expect.closeTo(0.25, 2)
	} }, { n: 2 }]);
	const revision = await library.repo.git('rev-parse', 'HEAD');
	await page.goto(hub.url + FOURTH + '&request=' + id + '&mark=2');
	const first = dialog.locator('[data-picture-mark="1"]');
	const second = dialog.locator('[data-picture-mark="2"]');
	const firstToggle = button(dialog, '① 영역만 표시');
	const secondToggle = button(dialog, '② 영역만 표시');
	await expect(second).toBeVisible(ready);
	await expect(first).toHaveCount(0);
	await expect(firstToggle).toHaveAttribute('aria-pressed', 'false');
	await expect(secondToggle).toHaveAttribute('aria-pressed', 'true');
	await expect(dialog.locator('[data-picture-input]')).toHaveCount(0);
	await expect(dialog).toContainText(text);
	await secondToggle.click();
	await expect(first).toBeVisible();
	await expect(second).toBeVisible();
	await expect(secondToggle).toHaveAttribute('aria-pressed', 'false');
	await firstToggle.click();
	await expect(first).toBeVisible();
	await expect(second).toHaveCount(0);
	await expect(firstToggle).toHaveAttribute('aria-pressed', 'true');
	await firstToggle.click();
	await expect(first).toBeVisible();
	await expect(second).toBeVisible();
	await expect(firstToggle).toHaveAttribute('aria-pressed', 'false');
	await button(dialog, '닫기').click();
	await expect(dialog).toHaveCount(0);
	await page.locator('article#request-' + id).getByRole('button', { name: /^①/ }).click();
	await expect(first).toBeVisible(ready);
	await expect(second).toHaveCount(0);
	await expect(firstToggle).toHaveAttribute('aria-pressed', 'true');
	await expect(dialog).toContainText(text);
	expect(await library.repo.git('rev-parse', 'HEAD')).toBe(revision);
	expect(await library.repo.git('status', '--short', '--', 'library/requests/' + id + '.json')).toBe('');
});

test('읽기 전용 실험에서 복사한 컴포넌트와 테마 요청의 첫 줄에 원래 참조와 실험 이름이 남는다', async ({ page, library }) => {
	const calls = await clipboard(page);
	const { url } = await experiment(await library.start(), library.repo, 'copy');
	await page.route('**/api/w/copy/requests', async (route) => {
		const response = await route.fetch();
		await route.fulfill({ response, json: { ...await response.json(), writable: false, canCreate: false } });
	});
	for (const [path, reference, selector, label] of [
		['/scenes?scene=chart', 'scene:chart', '[data-object-from="/values/0/0"]', '한 칸에서 시작 · 규칙 30 · 26.1'],
		['/themes?theme=' + NIGHT + '&large=1&stop=0', 'theme:' + NIGHT, 'h1:visible', '점으로 그리는 삼각수']
	]) {
		await page.goto(url + path);
		await page.locator('[data-point-request]').click(ready);
		await pickObject(page, selector, label);
		await expect(button(page, '요청 남기기')).toBeDisabled();
		await button(page.getByRole('dialog'), '글 복사').click();
		await expect.poll(() => calls.at(-1)?.split('\n')[0]).toBe(reference + ' · 실험 copy');
		expect(calls.at(-1)).toContain(label);
		expect(calls.at(-1)).toContain('"region"');
	}
});

/** 후보 선택과 읽기 전용 복사 중에도 창을 닫는 단추에 44px를 확보한다. */
async function touchCancel(dialog: Locator) {
	const cancel = button(dialog, '취소');
	await expect(cancel).toBeVisible();
	const box = await cancel.boundingBox();
	expect(box?.width).toBeGreaterThanOrEqual(44);
	expect(box?.height).toBeGreaterThanOrEqual(44);
}

test.describe('터치로 그림을 가리킨다', () => {
	test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
	test('접힌 테마에서 가리켜 적기로 저장하면 확인과 복사가 보이고 다시 접은 상태도 지킨다', async ({ page, library }) => {
		const calls = await clipboard(page);
		const { url, root } = await experiment(await library.start(), library.repo, 'points');
		await page.goto(url + '/themes?theme=' + NIGHT);
		const fold = review(page, NIGHT).locator('[data-fold]');
		await expect(fold).toHaveAttribute('aria-expanded', 'false', ready);
		await page.locator('[data-point-request]').tap(ready);
		await expect(page.locator('[data-picture-input]')).toBeVisible(ready);
		const text = '제목을 키워 주세요.';
		await field(page).fill(text);
		const request = await saved(page, root);
		expect(request).toMatchObject({ text, target: { theme: NIGHT } });
		await expect(fold).toHaveAttribute('aria-expanded', 'true');
		const article = page.locator('#request-' + request.id);
		const copy = button(article, '이 요청만 복사');
		await expect(article.getByText('요청을 저장했습니다')).toBeInViewport({ ratio: 1 });
		await expect(copy).toBeInViewport({ ratio: 1 });
		await copy.tap();
		const dialog = page.getByRole('dialog', { name: '요청 1건 전달' });
		await expect(dialog).toContainText('복사했습니다.');
		await expect.poll(() => calls).toHaveLength(1);
		expect(calls[0]).toContain('hub request show ' + request.id);
		expect(calls[0]).toContain(text);
		await button(dialog, '닫기').tap();
		await fold.tap();
		await choose(page, PAPER).tap();
		await choose(page, NIGHT).tap();
		await expect(fold).toHaveAttribute('aria-expanded', 'false');
		await expect(article).toHaveCount(0);
	});

	test('가까운 두 막대의 후보는 그림 아래에서 고르고, 취소하면 입력 면으로 돌아온다', async ({ page, library }) => {
		const { url } = await experiment(await library.start(), library.repo, 'bars');
		await page.goto(url + '/scenes?scene=chart');
		await page.locator('[data-point-request]').tap(ready);
		const dialog = page.getByRole('dialog');
		const input = dialog.locator('[data-picture-input]');
		const frame = dialog.frameLocator('iframe');
		const position = await center(input, frame.locator('[data-object-from="/values/0/0"]'));
		const choices = dialog.locator('[data-picture-choices]');
		const rows = choices.locator('[data-picture-candidate]');
		await input.focus();
		await input.tap({ position });
		await expect(rows).toHaveCount(2);
		await expect(rows.first()).toBeFocused();
		await expect(input).toBeInViewport({ ratio: 1 });
		await expect(choices).toBeInViewport({ ratio: 1 });
		const [chart, panel] = await Promise.all([input.boundingBox(), choices.boundingBox()]);
		if (!chart || !panel) throw new Error('차트와 후보 목록을 함께 볼 수 없습니다.');
		expect(panel.y - chart.y - chart.height).toBeGreaterThanOrEqual(4);
		expect(panel.width).toBeLessThanOrEqual(chart.width + 1);
		const heights = await choices.getByRole('button').evaluateAll((buttons) => buttons.map((b) => b.getBoundingClientRect().height));
		expect(heights).toHaveLength(3);
		expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
		await touchCancel(dialog);
		await expect(button(dialog, '대상 확인 중')).toBeDisabled();
		await page.keyboard.press('Escape');
		await expect(choices).toHaveCount(0);
		await expect(input).toBeFocused();
		await input.tap({ position });
		await button(choices, '선택 취소').tap();
		await expect(input).toBeFocused();
		await expect(field(page)).toHaveValue('');
		await input.tap({ position });
		await rows.filter({ hasText: '절반을 켜고 시작' }).tap();
		await expect(field(page)).toHaveValue('①');
		await expect(choices).toHaveCount(0);
		const selected = await center(input, frame.locator('[data-object-from="/values/1/0"]'));
		const shown = await center(input, dialog.locator('[data-picture-mark="1"]'));
		expect(Math.abs(shown.x - selected.x)).toBeLessThan(1);
		expect(Math.abs(shown.y - selected.y)).toBeLessThan(1);
	});

	test('읽기 전용 애셋은 저장하지 않고 번호와 선택한 영역까지 복사한다', async ({ page, library }) => {
		const calls = await clipboard(page);
		const hub = await library.start();
		const before = await library.repo.git('rev-parse', 'HEAD');
		await page.route('**/api/requests', async (route) => {
			const response = await route.fetch();
			await route.fulfill({ response, json: { ...await response.json(), writable: false } });
		});
		await page.goto(hub.url + '/assets?item=asset-rule-90');
		await page.locator('[data-point-request]').tap(ready);
		await page.locator('[data-picture-input]').tap(ready);
		await expect(page.getByRole('dialog')).toContainText('애셋 · 규칙 90의 반복무늬');
		await expect(page.getByRole('dialog')).not.toContainText('item:');
		await expect(field(page)).toHaveValue('①');
		await expect(button(page, '요청 남기기')).toBeDisabled();
		await expect(page.getByRole('dialog')).toContainText('글과 표시를 복사');
		expect(await page.getByRole('dialog').evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
		await touchCancel(page.getByRole('dialog'));
		await button(page, '글 복사').tap();
		await expect.poll(() => calls.at(-1)).toContain('① 영역만 표시');
		expect(calls.at(-1)?.split('\n')[0]).toBe('item:asset-rule-90 · 라이브');
		expect(calls.at(-1)).toContain('"region"');
		expect(await library.repo.git('rev-parse', 'HEAD')).toBe(before);
	});
});
