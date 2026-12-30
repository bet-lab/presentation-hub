/** 발표 화면에서 물체 핵심 자료 표시, 겹친 차트 후보 전환, 영역만 표시, 초안 분리, 가림 보호, 좁은 터치 흐름을 확인한다. */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { axe } from '../helpers/hub-screen.ts';
import { test } from '../helpers/request-pins.ts';

test.use({ viewport: { width: 1440, height: 900 } });
test.describe.configure({ timeout: 180_000 });

const SAVED = { timeout: 90_000 };
const field = (page: Page) => page.getByRole('textbox', { name: '요청 내용' });
const status = (page: Page) => page.locator('.ph-request-status');

/** 남긴 글이 칸에서 빠지면 요청 탭을 닫는다. 탭이 열려 있는 동안에는 목록이 말하므로 남겼다는 알림이 뜨지 않는다 */
async function closeTab(page: Page): Promise<void> {
	await expect(field(page)).toHaveValue('', SAVED);
	await page.keyboard.press('Escape');
	await expect(field(page)).toBeHidden();
}

/** pages 덱의 지정 정지 자리를 열고 그림이 설 때까지 기다린다. at=8 은 7번 슬라이드(density 차트)다 */
async function openPages(page: Page, site: string, at: number): Promise<void> {
	await page.goto(`${site}/decks/pages/present#s=0123456789abcdef0123456789abcdef&at=${at}`);
	await page.evaluate(() => window.__deck.ready());
}

/** 차트 점 요소의 화면 중심 좌표 */
async function dotCenter(page: Page, id: string): Promise<[number, number]> {
	const box = await page.locator(`.ph-stage:not([inert]) circle[data-object-id="${id}"]`).boundingBox();
	if (box === null) throw new Error(`차트 점 ${id} 가 없다`);
	return [box.x + box.width / 2, box.y + box.height / 2];
}

/** 처음 열 때부터 여러 점을 고를 때까지, 점의 일부도 칸에 가리지 않고 가운데를 직접 누를 수 있다. */
async function checkOpenChart(page: Page) {
	const dots = page.locator('.ph-stage:not([inert]) circle[data-object="점"]');
	await expect(dots).toHaveCount(14);
	await expect(page.locator('form.ph-request')).toBeVisible();
	await expect.poll(() => dots.evaluateAll((nodes) => {
		const box = document.querySelector('form.ph-request')?.getBoundingClientRect();
		if (!box) throw new Error('요청 칸이 없다');
		return nodes.filter((node) => {
			const r = node.getBoundingClientRect();
			const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
			return !top?.closest('.ph-pointing') ||
				(r.left < box.right && r.right > box.left && r.top < box.bottom && r.bottom > box.top);
		}).map((node) => node.getAttribute('data-object-id'));
	})).toEqual([]);
}

/** pages 덱에 새로 저장된 요청 JSON 목록(예제 기본 요청 1건 제외) */
async function savedRequests(root: string): Promise<Record<string, unknown>[]> {
	const dir = join(root, 'decks/pages/requests');
	const names = (await readdir(dir)).filter((file) => file.endsWith('.json') && file !== '83581f51-61ad-4ac4-b882-201a8342c816.json');
	return Promise.all(names.map(async (file) => JSON.parse(await readFile(join(dir, file), 'utf8')) as Record<string, unknown>));
}

test('차트 점의 계열·범주·값과 겹친 0세대 후보 전환, 영역만 표시 삭제가 실제 요청 파일까지 이어진다', async ({ page, pins }) => {
	await openPages(page, pins.url, 8);
	await page.keyboard.press('r');
	await expect(page.locator('.ph-request-hint')).toContainText('대상을 누르거나 영역을 드래그하면 번호가 붙습니다');
	await checkOpenChart(page);
	await page.setViewportSize({ width: 1280, height: 720 });
	await checkOpenChart(page);
	await page.setViewportSize({ width: 1440, height: 900 });
	await checkOpenChart(page);
	expect(await axe(page, '.ph-request')).toEqual([]);

	// 20세대 점 호버·클릭: 점 번호뿐 아니라 계열 · 범주 · 값이 보인다
	const [x20, y20] = await dotCenter(page, '1-2');
	await page.mouse.move(x20, y20);
	await expect(page.locator('.ph-aim')).toHaveText('점 1-2 · 규칙 30 · 20세대 · 52.7');
	await page.mouse.click(x20, y20);
	await expect(field(page)).toHaveValue('①');
	await expect(page.locator('.ph-request-mark[data-n="1"]')).toContainText('점 1-2 · 규칙 30 · 20세대 · 52.7');
	await checkOpenChart(page);

	// 0세대 겹친 두 계열(규칙 110 / 규칙 30): 호버에 겹침 수가 보이고, 클릭 뒤 규칙 30 으로 바꿔 고를 수 있다
	const [x0, y0] = await dotCenter(page, '2-1');
	await page.mouse.move(x0, y0);
	await expect(page.locator('.ph-aim')).toHaveText('점 2-1 · 규칙 110 · 0세대 · 49.4 · 겹침 2');
	await page.mouse.click(x0, y0);
	await expect(field(page)).toHaveValue('① ②');
	const mark2 = page.locator('.ph-request-mark[data-n="2"]');
	const candidates = mark2.locator('.ph-request-candidate');
	await expect(candidates).toHaveCount(2);
	await expect(candidates.nth(0)).toHaveAttribute('aria-pressed', 'true');
	await expect(candidates.nth(1)).toHaveText('점 1-1 · 규칙 30 · 0세대 · 49.4');
	await checkOpenChart(page);
	await page.setViewportSize({ width: 1280, height: 720 });
	await checkOpenChart(page);
	await page.setViewportSize({ width: 1440, height: 900 });
	await checkOpenChart(page);
	await candidates.nth(1).click();
	await expect(candidates.nth(1)).toHaveAttribute('aria-pressed', 'true');
	await expect(mark2.locator('.ph-request-mark-label')).toHaveText('점 1-1 · 규칙 30 · 0세대 · 49.4');
	await checkOpenChart(page);
	await page.mouse.click(...await dotCenter(page, '1-6'));
	const mark3 = page.locator('.ph-request-mark[data-n="3"]');
	await expect(mark3).toContainText('100세대');
	await expect(field(page)).toHaveValue('① ② ③');
	await checkOpenChart(page);
	await mark3.locator('[data-mark-act="remove"]').click();
	await expect(field(page)).toHaveValue('① ②');

	// 칸은 비켜선 무대 옆에 있어 그림을 가리지 않는다. 오른쪽 아래 빈 여백도 칸을 옮기지 않고 고른다.
	const form = page.locator('form.ph-request');
	const box = await form.boundingBox();
	const stage = await page.locator('.ph-stage:not([inert])').boundingBox();
	if (!box || !stage) throw new Error('요청 칸이나 무대가 없다');
	expect(box.x).toBeGreaterThanOrEqual(stage.x + stage.width);
	await expect(form.locator('[data-request-act="move"]')).toBeHidden();
	await page.mouse.click(stage.x + stage.width - 18, stage.y + stage.height - 18);
	await expect(mark3).toContainText('영역만 표시');
	await expect(mark3.locator('[data-mark-act="reselect"]')).toBeVisible();
	await mark3.locator('[data-mark-act="remove"]').click();
	await expect(field(page)).toHaveValue('① ②');
	await expect(page.locator('.ph-mark')).toHaveText(['①', '②']);
	expect(await page.locator('.ph-stage:not([inert])').boundingBox()).toEqual(stage);
	await checkOpenChart(page);

	await field(page).focus();
	await page.keyboard.type(' 값을 강조해 줘');
	expect(await axe(page, '.ph-request')).toEqual([]);
	await page.keyboard.press('ControlOrMeta+Enter');
	await closeTab(page);
	await expect(status(page)).toContainText('7번 슬라이드에 요청을 남겼습니다', SAVED);

	const rows = await savedRequests(pins.root);
	expect(rows).toHaveLength(1);
	expect(rows[0]).toMatchObject({
		text: '① ② 값을 강조해 줘',
		target: {
			segment: 'density',
			marks: [
				{ n: 1, object: { name: '점', id: '1-2', from: '/values/0/1', data: { 계열: '규칙 30', 범주: '20세대', 값: '52.7' } } },
				{ n: 2, object: { name: '점', id: '1-1', from: '/values/0/0', data: { 계열: '규칙 30', 범주: '0세대', 값: '49.4' } } }
			]
		}
	});
});

test('다른 장에서 R을 다시 열면 현재 장 새 요청과 이전 초안 이어쓰기를 분리하고, B/W 가림을 보호한다', async ({ page, pins }) => {
	await openPages(page, pins.url, 8);
	await page.keyboard.press('r');
	await field(page).fill('7번에서 쓰던 초안');
	await page.keyboard.press('Escape');
	await page.keyboard.press('ArrowRight');
	await page.evaluate(() => window.__deck.ready());
	await expect(page).toHaveURL(/&at=9$/);

	// 8번에서 R 을 열면 8번 새 요청이 기본이고 7번은 이어쓰기로 분리된다
	await page.keyboard.press('r');
	await expect(page.locator('.ph-request-name')).toHaveText('8번 슬라이드에 요청');
	await expect(field(page)).toHaveValue('');
	await expect(page.locator('.ph-pointing')).toBeVisible();
	await expect(page.locator('.ph-request-parked')).toContainText('7번 초안 이어쓰기');
	await field(page).fill('8번 제목을 줄여 줘');
	await page.keyboard.press('ControlOrMeta+Enter');
	await closeTab(page);
	await expect(status(page)).toContainText('8번 슬라이드에 요청을 남겼습니다', SAVED);

	const rows = await savedRequests(pins.root);
	expect(rows).toHaveLength(1);
	expect(rows[0]).toMatchObject({ target: { segment: 'rule-110' }, text: '8번 제목을 줄여 줘' });

	// 7번 초안 이어쓰기를 누르면 7번 초안이 복원되고 7번 슬라이드로 돌아간다
	await page.keyboard.press('r');
	await page.locator('[data-draft-act="resume"]').click();
	await page.evaluate(() => window.__deck.ready());
	await expect(page).toHaveURL(/&at=8$/);
	await expect(page.locator('.ph-request-name')).toHaveText('7번 슬라이드에 요청');
	await expect(field(page)).toHaveValue('7번에서 쓰던 초안');

	// B/W 화면 가림 중에는 가림을 풀지 않고 선택 중단 안내를 보인다
	await page.keyboard.press('Escape');
	await page.keyboard.press('b');
	await expect(page.locator('.ph-cover[data-color="black"]')).toBeVisible();
	await page.keyboard.press('r');
	await expect(page.locator('.ph-cover[data-color="black"]')).toBeVisible();
	await expect(page.locator('.ph-pointing')).toBeHidden();
	await expect(page.locator('.ph-request-cover')).toContainText('검은 화면 가림(B)');
	await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
	await page.keyboard.press('b');
	await expect(page.locator('.ph-cover')).toBeHidden();
	await expect(page.locator('.ph-pointing')).toBeVisible();
});

test('좁은 가로 화면(844x390)에서는 접힌 막대로 열려 차트 점을 가리지 않고, 먼저 찍은 뒤 펼쳐서 남긴다', async ({ page, pins }) => {
	await page.setViewportSize({ width: 844, height: 390 });
	await openPages(page, pins.url, 8);
	await page.keyboard.press('r');
	const form = page.locator('form.ph-request');
	await expect(form).toHaveAttribute('data-collapsed', '');

	await checkOpenChart(page);

	// 접힌 채로 점을 먼저 찍고, '글 쓰기'로 펼쳐 글을 마저 적어 남긴다
	const [x20, y20] = await dotCenter(page, '1-2');
	await page.mouse.click(x20, y20);
	await expect(page.locator('.ph-request-mark[data-n="1"]')).toContainText('규칙 30 · 20세대 · 52.7');
	await checkOpenChart(page);
	await page.mouse.click(...await dotCenter(page, '2-1'));
	const second = form.locator('.ph-request-mark[data-n="2"]');
	const candidates = second.locator('.ph-request-candidate');
	await expect(candidates).toHaveCount(2);
	await checkOpenChart(page);
	await candidates.nth(1).click();
	await expect(second.locator('.ph-request-mark-label')).toContainText('규칙 30 · 0세대');
	const toggle = form.locator('[data-request-act="toggle"]');
	await toggle.click();
	await second.locator('[data-mark-act="reselect"]').click();
	await expect(form).toHaveAttribute('data-collapsed', '');
	await checkOpenChart(page);
	await page.mouse.click(...await dotCenter(page, '1-6'));
	await expect(second).toContainText('100세대');
	await checkOpenChart(page);
	await page.keyboard.press('Escape');
	await expect(form).toBeHidden();
	await page.keyboard.press('r');
	await expect(second).toContainText('100세대');
	await checkOpenChart(page);
	await toggle.click();
	await expect(form).not.toHaveAttribute('data-collapsed', '');
	await expect(field(page)).toBeFocused();
	await expect(field(page)).toHaveValue('① ②');
	await page.keyboard.type(' 값을 표시해 줘');
	await page.locator('.ph-request-send').click();
	await expect(status(page)).toContainText('7번 슬라이드에 요청을 남겼습니다', SAVED);
});

test.describe('휴대폰에서 손으로 가리킬 때', () => {
	test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

	async function boxRequest(page: Page, site: string) {
		await page.goto(site + '/decks/tall/present#s=0123456789abcdef0123456789abcdef&at=0');
		await page.evaluate(() => window.__deck.ready());
		const bubble = page.locator('button.ph-slide-request');
		const open = async () => {
			if (await bubble.getAttribute('data-shown') === null) await page.touchscreen.tap(195, 422);
			await bubble.tap();
		};
		const shape = page.locator('.ph-stage:not([inert]) [data-box="0"]');
		const form = page.locator('form.ph-request');
		const toggle = form.locator('[data-request-act="toggle"]');
		await open();
		const old = await shape.boundingBox();
		if (!old) throw new Error('옮길 상자가 없다');
		await page.touchscreen.tap(old.x + old.width / 2, old.y + old.height / 2);
		await toggle.tap();
		await expect(field(page)).toHaveValue('①');
		const text = '①의 둘레를 비워 주세요.';
		await field(page).fill(text);
		return { open, form, shape, toggle, text };
	}

	async function moveBox(page: Page, site: string, addSlide = false) {
		const api = site + '/api/decks/tall';
		const opened = await page.request.get(api);
		const deck = await opened.json();
		if (addSlide) deck.segments.push({ ...structuredClone(deck.segments[0]), id: 'another' });
		Object.assign(deck.segments[0].props.boxes[0], { x: 900, y: 520 });
		const saved = await page.request.put(api, { headers: { origin: site, 'if-match': opened.headers().etag }, data: deck, ...SAVED });
		expect(saved.status()).toBe(204);
	}

	async function checkRow(form: Locator) {
		const buttons = form.locator('.ph-request-body button');
		const row = await buttons.evaluateAll((list) => list.map((button) => {
			const { y, width, height } = button.getBoundingClientRect();
			return { y, width, height };
		}));
		expect(row).toHaveLength(3);
		expect(new Set(row.map(({ y }) => y)).size).toBe(1);
		expect(row.every(({ width, height }) => width >= 44 && height >= 44)).toBe(true);
		expect(await form.evaluate((box) => box.scrollWidth <= box.clientWidth)).toBe(true);
	}

	test('못 남긴 글의 알림만 닫고 말풍선과 새로고침으로 되찾아도 복사 단추가 옮긴 상자를 가리지 않는다', async ({ page, pins }) => {
		const { open, form, shape, toggle, text } = await boxRequest(page, pins.url);
		await moveBox(page, pins.url);
		await form.locator('.ph-request-send').tap();
		await expect(status(page)).toContainText('그림이 바뀌었습니다', SAVED);
		const hide = status(page).getByRole('button', { name: '알림 닫기' });
		expect((await hide.boundingBox())?.height).toBeGreaterThanOrEqual(44);
		await hide.tap();
		await expect(status(page)).toBeHidden();
		await open();
		await expect(status(page)).toContainText(text);
		await hide.tap();
		await page.reload();
		await page.evaluate(() => window.__deck.ready());
		await status(page).getByRole('button', { name: '다시 쓰기' }).tap();
		await expect(field(page)).toHaveValue(text);
		await expect(form.locator('.ph-request-send')).toBeDisabled();
		await expect(form.locator('.ph-request-problem')).toContainText('이전 그림의 ①');
		await checkRow(form);
		const moved = await shape.boundingBox();
		if (!moved) throw new Error('옮긴 상자가 없다');
		expect((await form.boundingBox())?.y).toBeGreaterThanOrEqual(moved.y + moved.height + 8);
		await form.getByRole('button', { name: '글 복사' }).tap();
		await expect(form.locator('.ph-request-problem-bar .ph-request-copy-state')).toHaveText(/복사했습니다|복사하지 못했습니다/);
		await checkRow(form);
		await page.setViewportSize({ width: 320, height: 568 });
		await checkRow(form);
		await toggle.tap();
		await expect(form.locator('.ph-request-body')).toBeHidden();
		await toggle.tap();
		await expect(field(page)).toHaveValue(text);
	});

	test('저장 응답을 잃은 초안은 그림이 바뀌거나 다른 초안이 남아 있어도 옮긴 상자 아래에 펼친다', async ({ page, pins }) => {
		const { form, shape, text } = await boxRequest(page, pins.url);
		const posts: number[] = [];
		await page.route('**/api/requests', async (route) => {
			if (route.request().method() !== 'POST') return route.continue();
			posts.push((await route.fetch({ maxRetries: 0 })).status());
			await route.abort('failed');
		});
		const warning = '저장 결과를 확인할 수 없습니다. 다시 남기기 전에 허브의 ‘요청’ 화면을 확인해 주세요.';
		await form.locator('.ph-request-send').tap();
		await expect(status(page)).toContainText(warning, SAVED);
		expect(posts).toEqual([201]);
		await moveBox(page, pins.url, true);
		await page.reload();
		await page.evaluate(() => window.__deck.ready());
		await status(page).getByRole('button', { name: '다시 쓰기' }).tap();
		await expect(field(page)).toHaveValue(text);
		await expect(field(page)).toBeFocused();
		await expect(form.locator('.ph-request-send')).toBeDisabled();
		await expect(form.getByRole('button', { name: '① 다시 고르기' })).toBeVisible();
		const problem = form.locator('.ph-request-problem');
		await expect(problem).toContainText('이전 그림의 ① 표시를 ‘다시 고르기’로 지금 그림에서 다시 가리켜 주세요.');
		const checkSpace = async () => {
			await expect(problem).toContainText(warning);
			const moved = await shape.boundingBox();
			if (!moved) throw new Error('옮긴 상자가 없다');
			expect((await form.boundingBox())?.y).toBeGreaterThanOrEqual(moved.y + moved.height + 8);
			await checkRow(form);
			for (const control of await form.locator('button:visible, textarea').all()) {
				await expect(control).toBeInViewport({ ratio: 1 });
				const rect = await control.boundingBox();
				expect(rect?.width).toBeGreaterThanOrEqual(44);
				expect(rect?.height).toBeGreaterThanOrEqual(44);
			}
		};
		await checkSpace();
		await form.getByRole('button', { name: '글 복사' }).tap();
		await expect(form.locator('.ph-request-problem-bar .ph-request-copy-state')).toHaveText(/복사했습니다|복사하지 못했습니다/);
		await checkSpace();
		await form.getByRole('button', { name: '① 삭제' }).tap();
		await expect(problem).toHaveText(warning);
		await page.keyboard.press('Escape');
		await page.keyboard.press('ArrowRight');
		await page.evaluate(() => window.__deck.ready());
		await page.keyboard.press('r');
		await form.locator('[data-request-act="toggle"]').tap();
		await field(page).fill('둘째 장에서 쓰는 글');
		const checkResumeButton = async (name: string) => {
			const button = form.getByRole('button', { name, exact: true });
			await expect(button).toBeVisible();
			const { textWidth, buttonHeight, leftGap, rightGap } = await button.evaluate((element) => {
				const bounds = element.getBoundingClientRect();
				const style = getComputedStyle(element);
				const range = document.createRange();
				range.selectNodeContents(element);
				const text = range.getBoundingClientRect();
				return {
					textWidth: text.width,
					buttonHeight: bounds.height,
					leftGap: text.left - bounds.left - parseFloat(style.borderLeftWidth) - parseFloat(style.paddingLeft),
					rightGap: bounds.right - text.right - parseFloat(style.borderRightWidth) - parseFloat(style.paddingRight)
				};
			});
			expect(textWidth).toBeGreaterThan(0);
			expect(buttonHeight).toBeGreaterThanOrEqual(44);
			expect(leftGap).toBeGreaterThanOrEqual(-0.1);
			expect(rightGap).toBeGreaterThanOrEqual(-0.1);
			return button;
		};
		await page.setViewportSize({ width: 320, height: 640 });
		await (await checkResumeButton('1번 초안 이어쓰기')).tap();
		await page.evaluate(() => window.__deck.ready());
		await checkResumeButton('2번 초안 이어쓰기');
		await page.setViewportSize({ width: 390, height: 844 });
		await expect(field(page)).toHaveValue('의 둘레를 비워 주세요.');
		await checkSpace();
		expect(posts).toEqual([201]);
	});

	test('320×640에서 다시 고른 상자와 번호가 글 쓰기에 가려지면 칸만 위로 옮긴다', async ({ page, pins }) => {
		await page.setViewportSize({ width: 320, height: 640 });
		const { form, shape, toggle, text } = await boxRequest(page, pins.url);
		await page.route('**/api/requests', (route) => route.request().method() === 'POST' ? route.abort('failed') : route.continue());
		await form.locator('.ph-request-send').tap();
		await expect(status(page)).toContainText('저장 결과를 확인할 수 없습니다', SAVED);
		await moveBox(page, pins.url);
		await page.reload();
		await page.evaluate(() => window.__deck.ready());
		await status(page).getByRole('button', { name: '다시 쓰기' }).tap();
		const badge = page.locator('.ph-mark span');
		await expect(badge).toHaveCount(0);
		await expect(form).not.toHaveAttribute('data-opposite');
		await expect(form.locator('.ph-request-send')).toBeDisabled();
		await form.getByRole('button', { name: '① 다시 고르기' }).tap();
		const moved = await shape.boundingBox();
		if (!moved) throw new Error('옮긴 상자가 없다');
		await page.touchscreen.tap(moved.x + moved.width / 2, moved.y + moved.height / 2);
		await expect(badge).toHaveText('①');
		await expect(form).not.toHaveAttribute('data-opposite');
		await toggle.tap();
		await expect(field(page)).toBeFocused();
		await expect(field(page)).toHaveValue(text);
		await expect(form.locator('.ph-request-problem')).toContainText('다시 남기기 전에');
		await expect(form.locator('.ph-request-send')).toBeEnabled();
		const top = await form.boundingBox();
		const number = await badge.boundingBox();
		if (!top || !number) throw new Error('요청 칸이나 번호가 없다');
		expect(await shape.boundingBox()).toEqual(moved);
		expect(top.y + top.height).toBeLessThanOrEqual(moved.y);
		expect(top.y + top.height).toBeLessThanOrEqual(number.y);

		// 직접 아래로 옮기면 같은 글을 다시 펼쳐도 그 선택을 지킨다.
		await form.locator('[data-request-act="move"]').tap();
		await toggle.tap();
		await toggle.press('Enter');
		await expect(field(page)).toBeFocused();
		await expect(form).not.toHaveAttribute('data-opposite');
	});

	test('가로로 들고 한 점을 고른 뒤 글을 펼쳐도 차트 점을 계속 누를 수 있다', async ({ page, pins }) => {
		await page.setViewportSize({ width: 844, height: 390 });
		await openPages(page, pins.url, 8);
		await page.keyboard.press('r');
		await checkOpenChart(page);
		await page.touchscreen.tap(...await dotCenter(page, '1-2'));
		const form = page.locator('form.ph-request');
		await expect(form).toHaveAttribute('data-summary', '');
		await checkOpenChart(page);
		const toggle = form.locator('[data-request-act="toggle"]');
		await toggle.tap();
		await expect(field(page)).toHaveValue('①');
		await checkOpenChart(page);
		await toggle.tap();
		await page.touchscreen.tap(...await dotCenter(page, '2-1'));
		await expect(form.locator('.ph-request-candidate')).toHaveCount(2);
		await checkOpenChart(page);
		await form.locator('[data-request-act="cancel"]').tap();
		await expect(form).toBeHidden();
	});

	test('두 후보와 글을 펼쳐도 무대 아래위 여백에 들어가며 후보와 삭제 단추를 손으로 누른다', async ({ page, pins }) => {
		await openPages(page, pins.url, 8);
		await page.keyboard.press('r');
		const form = page.locator('form.ph-request');
		const layer = await page.locator('.ph-pointing').boundingBox();
		if (!layer) throw new Error('고르는 층이 없다');
		const checkMargin = async (side: 'above' | 'below') => {
			await checkOpenChart(page);
			const box = await form.boundingBox();
			if (!box) throw new Error('요청 칸이 없다');
			const gap = side === 'above' ? layer.y - box.y - box.height : box.y - layer.y - layer.height;
			expect(gap).toBeGreaterThanOrEqual(8);
		};
		await checkMargin('below');
		await page.touchscreen.tap(...await dotCenter(page, '2-1'));
		const candidates = form.locator('.ph-request-candidate');
		await expect(candidates).toHaveCount(2);
		await checkMargin('below');
		await form.locator('[data-request-act="toggle"]').tap();
		await expect(field(page)).toBeFocused();
		await checkMargin('below');
		const buttons = form.locator('.ph-request-candidate, [data-mark-act="remove"]');
		await expect(buttons).toHaveCount(3);
		for (const button of await buttons.all()) {
			await expect(button).toBeInViewport({ ratio: 1 });
			const bounds = await button.boundingBox();
			expect(bounds?.width).toBeGreaterThanOrEqual(44);
			expect(bounds?.height).toBeGreaterThanOrEqual(44);
		}
		await candidates.nth(1).tap();
		await expect(candidates.nth(1)).toHaveAttribute('aria-pressed', 'true');
		await form.locator('[data-request-act="move"]').tap();
		await checkMargin('above');
		await form.locator('[data-mark-act="remove"]').tap();
		await expect(field(page)).toHaveValue('');
		await form.getByRole('button', { name: '취소' }).tap();
		await expect(form).toBeHidden();
		await expect(page).toHaveURL(/&at=8$/);
	});
});

test('세로 휴대폰(390x844)에서도 말풍선으로 열어 대상을 가리키지 않고 글만 남길 수 있다', async ({ page, pins }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await openPages(page, pins.url, 8);
	await page.locator('button.ph-slide-request').click({ force: true });
	await expect(page.locator('form.ph-request')).toHaveAttribute('data-collapsed', '');
	await page.locator('[data-request-act="toggle"]').click();
	await field(page).fill('차트 범례 간격을 넓혀 줘');
	await page.locator('.ph-request-send').click();
	await expect(status(page)).toContainText('7번 슬라이드에 요청을 남겼습니다', SAVED);
});

test('권한 대기 중 번호를 스쳐도 전송하고 대상 변경(409)으로 거절되면 다시 골라 남길 수 있다', async ({ page, pins }) => {
	await openPages(page, pins.url, 8);
	const access = Promise.withResolvers<void>();
	await page.route('**/api/requests?access=1', async (route) => {
		await access.promise;
		await route.continue();
	}, { times: 1 });
	let blocked = true;
	await page.route('**/api/requests', async (route) => {
		if (route.request().method() === 'POST' && blocked) {
			blocked = false;
			await route.fulfill({
				status: 409,
				contentType: 'application/json',
				body: JSON.stringify({ message: '차트 순서가 바뀌어 대상이 일치하지 않습니다.' })
			});
			return;
		}
		await route.continue();
	});

	try {
		await page.keyboard.press('r');
		await expect(field(page)).toBeFocused();
		await page.mouse.click(...await dotCenter(page, '1-2'));
		await expect(field(page)).toHaveValue('①');
		await field(page).focus();
		await page.keyboard.type(' 색을 진하게 해 줘');
		await page.keyboard.press('ControlOrMeta+Enter');
		await expect(page.locator('.ph-request-send')).toBeDisabled();
		await expect(page.locator('.ph-request-send')).toHaveAttribute('aria-busy', 'true');
		await page.locator('.ph-request-mark-pick').hover();
		await field(page).hover();
	} finally {
		access.resolve();
	}

	await expect(status(page)).toContainText('차트 순서가 바뀌어 대상이 일치하지 않습니다.');
	await expect(status(page)).toContainText('글은 그대로 남아 있습니다');
	await page.locator('.ph-request-status [data-act="rewrite"]').click();
	await expect(field(page)).toHaveValue('① 색을 진하게 해 줘');
	await page.locator('.ph-request-mark[data-n="1"] [data-mark-act="reselect"]').click();
	await page.mouse.click(...await dotCenter(page, '1-3'));
	await expect(page.locator('.ph-request-mark[data-n="1"]')).toContainText('40세대');
	await page.locator('.ph-request-send').click();
	await closeTab(page);
	await expect(status(page)).toContainText('7번 슬라이드에 요청을 남겼습니다', SAVED);

	const rows = await savedRequests(pins.root);
	expect(rows).toHaveLength(1);
	expect(rows[0]).toMatchObject({
		target: { segment: 'density', marks: [{ n: 1, object: { id: '1-3', from: '/values/0/2' } }] }
	});
});

test('발표를 고친 뒤 U 전에 두른 영역은 저장하지 않고 새 그림에서 다시 고른 번호만 받는다', async ({ page, pins }) => {
	await page.goto(pins.url + '/decks/tall/present#s=0123456789abcdef0123456789abcdef&at=0');
	await page.evaluate(() => window.__deck.ready());
	const shape = page.locator('.ph-stage:not([inert]) [data-box="0"]');
	const old = await shape.boundingBox();
	if (!old) throw new Error('옮길 상자가 없다');
	/** 권한 확인과 목록 조회는 건너뛰고 실제 등록의 응답을 받는다. */
	const submit = async () => {
		const result = page.waitForResponse((res) => res.request().method() === 'POST' && res.url() === pins.url + '/api/requests', SAVED);
		await page.locator('.ph-request-send').click();
		return result;
	};
	/** 탭이 열려 비켜선 상자 */
	const beside = async () => {
		const box = await shape.boundingBox();
		if (!box) throw new Error('비켜선 상자가 없다');
		return box;
	};
	await page.keyboard.press('r');
	await expect(field(page)).toBeFocused();
	const aside = await beside();
	expect(aside.x + aside.width).toBeLessThan(old.x + old.width);
	await page.mouse.click(aside.x + aside.width / 2, aside.y + aside.height / 2);
	await expect(field(page)).toHaveValue('①');
	await field(page).fill('① 오른쪽으로 옮겨 주세요');
	const first = await submit();
	await closeTab(page);
	expect(first.status()).toBe(201);
	const { id } = await first.json();

	const api = pins.url + '/api/decks/tall';
	const opened = await page.request.get(api);
	const deck = await opened.json();
	Object.assign(deck.segments[0].props.boxes[0], { x: 900, y: 140 });
	const saved = await page.request.put(api, { headers: { origin: pins.url, 'if-match': opened.headers().etag }, data: deck, ...SAVED });
	expect(saved.status()).toBe(204);
	await pins.reply('tall', id, '옮겼습니다.');
	await expect(status(page)).toContainText('1번 슬라이드 수정됨', SAVED);
	expect(await shape.boundingBox()).toEqual(old);
	const before = await pins.git('rev-parse', 'HEAD');
	await page.keyboard.press('r');
	await expect(field(page)).toBeFocused();
	await page.mouse.move(aside.x - 20, aside.y - 20);
	await page.mouse.down();
	await page.mouse.move(aside.x + aside.width + 20, aside.y + aside.height + 20, { steps: 5 });
	await page.mouse.up();
	await expect(field(page)).toHaveValue('①');
	await field(page).fill('① 둘레를 비워 주세요');
	const stale = await submit();
	expect(stale.status()).toBe(409);
	expect(stale.request().postDataJSON().target.marks[0]).not.toHaveProperty('object');
	await expect(status(page).locator('p').first()).toHaveText('발표를 연 뒤 그림이 바뀌었습니다. 글은 그대로 남아 있습니다. 발표를 다시 열고 대상을 다시 가리켜 주세요.');
	expect(await pins.git('rev-parse', 'HEAD')).toBe(before);

	await page.keyboard.press('u');
	await expect.poll(async () => (await shape.boundingBox())?.x ?? 0, SAVED).toBeGreaterThan(old.x + old.width);
	await page.evaluate(() => window.__deck.ready());
	await page.getByRole('button', { name: '다시 쓰기' }).click();
	await expect(field(page)).toHaveValue('① 둘레를 비워 주세요');
	await expect(page.locator('.ph-mark')).toHaveCount(0);
	await expect(page.locator('.ph-request-send')).toBeDisabled();
	await page.getByRole('button', { name: '① 다시 고르기' }).click();
	const moved = await shape.boundingBox();
	if (!moved) throw new Error('옮긴 상자가 없다');
	await page.mouse.click(moved.x + moved.width / 2, moved.y + moved.height / 2);
	await expect(page.locator('.ph-mark')).toHaveText('①');
	const next = await submit();
	expect(next.status()).toBe(201);
	const stored = JSON.parse(await pins.file('decks/tall/requests/' + (await next.json()).id + '.json'));
	expect(stored).toMatchObject({ text: '① 둘레를 비워 주세요', target: { marks: [{ n: 1, region: { x: 900, y: 140 }, object: { from: '/boxes/0' } }] } });
	expect(stored).not.toHaveProperty('picture');
});
