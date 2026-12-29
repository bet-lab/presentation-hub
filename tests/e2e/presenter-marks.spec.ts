import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { axe } from '../helpers/hub-screen.ts';

const token = '0123456789abcdef0123456789abcdef';
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const records = (page: Page) => page.getByRole('button', { name: /^기록 / });
const field = (page: Page) => page.getByRole('textbox', { name: '개인 메모' });
const at = (page: Page, index: number) => expect(page.locator('.ph-presenter-stop[aria-current]')).toHaveAttribute('data-at', String(index));

async function open(stage: Page, deck = 'pages', index = 3) {
	await stage.goto(`/decks/${deck}/present#s=${token}&at=${index}`);
	await stage.evaluate(() => window.__deck.ready());
	const [view] = await Promise.all([stage.waitForEvent('popup'), stage.keyboard.press('p')]);
	await view.setViewportSize({ width: 1100, height: 760 });
	await at(view, index);
	await expect(button(view, '표시')).toBeEnabled();
	await expect(view.locator('.ph-presenter-frame[data-state=shown]')).toHaveCount(2);
	return view;
}

async function exported(view: Page) {
	const [download] = await Promise.all([view.waitForEvent('download'), button(view, '내보내기').click()]);
	const data = await readFile(await download.path(), 'utf8');
	expect(data).not.toContain(token);
	return JSON.parse(data).marks;
}

async function accessible(view: Page) {
	const issues = (await axe(view)).filter((v) => v.impact === 'serious' || v.impact === 'critical');
	expect(issues.map((v) => [v.id, ...v.nodes.map((n) => n.target)])).toEqual([]);
}

async function toastAboveSlide(view: Page) {
	const toast = view.locator('.ph-mark-toast');
	await expect(toast).toBeVisible();
	const gaps = await toast.evaluate((el) => {
		const box = (selector: string) => {
			const target = document.querySelector(selector);
			if (!target) throw new Error(selector);
			return target.getBoundingClientRect();
		};
		const alert = el.getBoundingClientRect();
		return [
			alert.top - box('.ph-presenter-bar').bottom,
			alert.left - box('.ph-presenter-now .ph-presenter-label').right,
			box('.ph-presenter-now .ph-presenter-where').left - alert.right,
			box('.ph-presenter-now .ph-presenter-frame').top - alert.bottom
		];
	});
	expect(Math.min(...gaps)).toBeGreaterThan(0);
}

test.describe('휴대폰에서 표시와 전체 보기', () => {
	test.use({ hasTouch: true });
	test('지금과 장면 번호 사이에 실행 취소가 떠도 두 화면과 노트는 움직이지 않는다', async ({ page }) => {
		const view = await open(page);
		await view.setViewportSize({ width: 390, height: 844 });
		await expect(view.getByRole('separator')).toHaveAttribute('aria-orientation', 'horizontal');
		const measure = () => view.locator('.ph-presenter-frame, .ph-presenter-notes-body').evaluateAll((items) =>
			items.map((el) => el.getBoundingClientRect().toJSON()));
		const before = await measure();
		await view.keyboard.press('m');
		await toastAboveSlide(view);
		expect(await measure()).toEqual(before);
		await button(view, '실행 취소').tap();
		await expect(records(view)).toHaveAccessibleName('기록 0개');
	});

	test('전체 보기를 열기 전과 연 뒤에 표시해도 필터와 실행 취소를 함께 누를 수 있다', async ({ page }) => {
		const view = await open(page);
		for (const [width, height, first, second] of [
			[320, 568, 'm', 'o'],
			[360, 568, 'o', 'm'],
			[480, 260, 'm', 'o']
		] as const) {
			await view.setViewportSize({ width, height });
			await view.keyboard.press(first);
			await view.keyboard.press(second);
			const filter = button(view, '표시한 장면만');
			const undo = button(view, '실행 취소');
			await expect(undo).toBeInViewport({ ratio: 1 });
			await expect(filter).toBeInViewport({ ratio: 1 });
			const box = await undo.evaluate((el) => el.getBoundingClientRect().toJSON());
			expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
			expect(await filter.evaluate((el) => el.getBoundingClientRect().left)).toBeGreaterThan(box.right);
			expect(await view.locator('.ph-review-head h2').evaluate((el) => el.getBoundingClientRect().right)).toBeLessThan(box.left);
			await filter.tap();
			await undo.tap();
			await expect(records(view)).toHaveAccessibleName('기록 0개');
			await view.keyboard.press('Escape');
			await expect(filter).toBeHidden();
		}
	});
});

test('표시 직후에도 초점과 영상, 시계가 그대로이고 다음 장면 키와 실행 취소가 각각 한 번만 동작한다', async ({ page }) => {
	const view = await open(page, 'demo', 7);
	const video = page.locator('.ph-stage:not([inert]) video').first();
	await expect(video).toBeAttached();
	const before = await video.evaluate((v: HTMLVideoElement) => [v.currentTime, v.muted, v.paused, v.volume, v.currentSrc]);
	const focus = await page.evaluateHandle(() => document.activeElement);
	const now = view.locator('.ph-presenter-notes');
	const size = await now.boundingBox();
	await button(view, '다음').focus();
	await view.keyboard.down('m');
	await view.keyboard.down('m');
	await view.keyboard.up('m');
	await expect(button(view, '다음')).toBeFocused();
	await toastAboveSlide(view);
	await expect(records(view)).toHaveAccessibleName('기록 1개');
	await expect(button(view, '재기 시작')).toBeVisible();
	await expect(page).toHaveURL(/&at=7$/);
	expect(await page.evaluate((el) => el === document.activeElement, focus)).toBe(true);
	expect(await video.evaluate((v: HTMLVideoElement) => [v.currentTime, v.muted, v.paused, v.volume, v.currentSrc])).toEqual(before);
	expect(await now.boundingBox()).toEqual(size);
	await view.keyboard.press('PageDown');
	await at(view, 8);
	await button(view, '실행 취소').click();
	await expect(records(view)).toHaveAccessibleName('기록 0개');
	await view.keyboard.press('ArrowLeft');
	await at(view, 7);
	await button(view, '표시').click();
	await view.keyboard.press('Space');
	await at(view, 8);
	await expect(records(view)).toHaveAccessibleName('기록 1개');
});

test('개인 메모는 저장 전까지 원래 표시를 유지하고, 다른 창에서 넘겨도 그 자리에만 남는다', async ({ page, context }) => {
	const view = await open(page);
	const secret = '말을 조금 늦출 부분';
	const writes: string[] = [];
	context.on('request', (request) => {
		if (!['GET', 'HEAD'].includes(request.method()) || decodeURI(request.url()).includes(secret)) writes.push(request.url());
	});
	await page.evaluate((token) => {
		const channel = new BroadcastChannel('ph-presenter-link-' + token);
		const seen: unknown[] = [];
		channel.onmessage = (event) => seen.push(event.data);
		window.__spy = { seen, channel };
	}, token);
	await view.setViewportSize({ width: 390, height: 844 });
	await expect(view.getByRole('separator')).toHaveAttribute('aria-orientation', 'horizontal');
	await expect(view.getByRole('combobox')).toHaveValue('cue');
	await expect(view.locator('.ph-presenter-cue')).toHaveText('칸의 30%를 채워 시작한 판이다.');
	const size = await view.locator('.ph-presenter-notes').boundingBox();
	for (const control of await view.locator('.ph-mark-tools button').all()) await expect(control).toBeInViewport({ ratio: 1 });
	await view.keyboard.press('m');
	await toastAboveSlide(view);
	await view.keyboard.press('r');
	await expect(field(view)).toBeFocused();
	await field(view).fill(secret);
	await field(view).press('Escape');
	await expect(field(view)).toBeHidden();
	await expect(records(view)).toHaveAccessibleName('기록 1개');
	await records(view).click();
	expect(await exported(view)).toMatchObject([{ memo: '' }]);
	await button(view, '닫기').click();
	await view.keyboard.press('r');
	await expect(field(view)).toHaveValue(secret);
	await accessible(view);
	await page.keyboard.press('ArrowRight');
	await at(view, 4);
	await expect(view.getByRole('dialog')).toContainText('슬라이드 3 · 장면 2');
	await field(view).press('Control+Enter');
	await expect(field(view)).toBeHidden();
	await expect(view.locator('.ph-presenter-stop[data-marked]')).toHaveAttribute('data-at', '3');
	expect(await view.locator('.ph-presenter-notes').boundingBox()).toEqual(size);
	await expect(page.locator('body')).not.toContainText(secret);
	await expect(view.locator('.ph-presenter-notes')).not.toContainText(secret);
	expect(writes).toEqual([]);
	const sent = await page.evaluate(() => JSON.stringify(window.__spy?.seen));
	expect(sent).not.toContain(secret);
	expect(sent).not.toContain('"cmd"');
	await records(view).click();
	await expect(view.getByRole('dialog')).toContainText(secret);
	await accessible(view);
	const entries = await exported(view);
	expect(entries).toEqual([expect.objectContaining({
		deck: 'pages', workspace: null, baked: false, run: expect.any(String), revision: expect.any(String),
		target: { at: 3, segment: 2, beat: 1, progress: 0.5, segmentId: 'life' }, from: null, memo: secret,
		clockWaiting: true, elapsedMs: 0
	})]);
	await view.close();
	await page.goto('about:blank');
	const again = await open(page);
	await expect(again.locator('.ph-presenter-stop[data-marked]')).toHaveAttribute('data-at', '3');
	await again.keyboard.press('m');
	await records(again).click();
	const reopened = await exported(again);
	expect(reopened[1]).toEqual(entries[0]);
	expect(reopened[0].run).not.toBe(entries[0].run);
	await again.getByRole('button', { name: /메모 편집/ }).click();
	await field(again).fill('');
	await button(again, '메모 삭제').click();
	await expect(again.getByRole('dialog')).not.toContainText(secret);
	await again.getByRole('button', { name: /표시 삭제/ }).first().click();
	await button(again, '삭제').click();
	expect(await exported(again)).toHaveLength(1);
	await page.keyboard.press('r');
	await expect(page.getByRole('textbox', { name: '요청 내용' })).toBeVisible();
	await page.keyboard.press('Escape');
});

test('모핑이 진행 중일 때만 표시 기록에 나가는 자리와 도착 자리가 함께 남는다', async ({ page }) => {
	const view = await open(page, 'demo');
	await page.evaluate(() => {
		const now = performance.now();
		performance.now = () => now;
	});
	await page.keyboard.press('ArrowRight');
	await expect(page.locator('.ph-morph')).toHaveCount(1);
	await at(view, 4);
	await view.keyboard.press('m');
	await expect(page.locator('.ph-morph')).toHaveCount(1);
	await page.evaluate(() => { Reflect.deleteProperty(performance, 'now'); });
	await page.evaluate(() => window.__deck.ready());
	await view.keyboard.press('m');
	await records(view).click();
	const rows = await exported(view);
	expect(rows[1]).toMatchObject({
		from: { at: 3, segmentId: 'board-rules', beat: 3 }, target: { at: 4, segmentId: 'local-rule', beat: 0 }
	});
	expect(rows[0]).toMatchObject({ from: null, target: { at: 4, segmentId: 'local-rule' } });
});

test('서로 다른 두 창의 표시와 메모를 합치고 다른 창의 삭제를 덮어쓰지 않는다', async ({ page, context }) => {
	const one = await open(page);
	const two = await context.newPage();
	await two.goto(one.url());
	await at(two, 3);
	await Promise.all([one.keyboard.press('m'), two.keyboard.press('m')]);
	for (const view of [one, two]) await expect(records(view)).toHaveAccessibleName('기록 2개');
	await one.keyboard.press('r');
	await field(one).fill('이 창의 메모');
	await button(one, '저장').click();
	await records(two).click();
	await expect(two.getByRole('dialog')).toContainText('이 창의 메모');
	await two.getByRole('button', { name: /메모 편집/ }).click();
	await field(two).fill('저장 전 글');
	await records(one).click();
	await one.locator('.ph-mark-list li').filter({ hasText: '이 창의 메모' }).getByRole('button', { name: /표시 삭제/ }).click();
	await button(one, '삭제').click();
	await button(two, '저장').click();
	await expect(field(two)).toHaveValue('저장 전 글');
	await expect(two.getByRole('alert')).toContainText('다른 창');
	await button(two, '취소').click();
	expect(await exported(two)).toMatchObject([{ memo: '' }]);
});

test('저장 차단은 이 창에 보존한 결과를 알리고, 삭제가 막혀도 기존 글을 유지한다', async ({ page }) => {
	const view = await open(page);
	await view.keyboard.press('m');
	await view.evaluate(() => {
		Storage.prototype.removeItem = () => { throw new DOMException('차단', 'SecurityError'); };
	});
	await button(view, '실행 취소').click();
	await expect(view.locator('.ph-mark-toast')).toContainText('지우지 못했습니다');
	await view.evaluate(() => {
		Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('차단', 'SecurityError'); } });
	});
	await view.keyboard.press('r');
	await field(view).fill('이 창에 남긴 글');
	await button(view, '저장').click();
	await expect(view.locator('.ph-mark-toast')).toContainText('이 창에만 보관');
	await records(view).click();
	await expect(view.getByRole('dialog')).toContainText('이 창에만 보관 중');
	expect(await exported(view)).toEqual(expect.arrayContaining([expect.objectContaining({ memo: '이 창에 남긴 글' })]));
	await view.reload();
	await at(view, 3);
	await expect(records(view)).toHaveAccessibleName('기록 1개');
});
