import { checkPresentKeys } from '../helpers/present-keys.ts';
import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../helpers/editor-save.ts';
import type { DeckWindow } from '../../src/slices/stage/index.ts';

// 발표 중에 청중 화면을 잃었을 때. 닫기 전에 브라우저가 한 번 묻고, 그래도 닫혔으면 열려 있던 발표자 보기가 그 자리와 시계를 이어 준다.

// Playwright가 평소에 끄는 Chrome의 팝업 차단을 그대로 둔다.
test.use({ launchOptions: { ignoreDefaultArgs: ['--disable-popup-blocking'] } });

declare global {
	interface Window {
		__deck: DeckWindow;
	}
}

const TOKEN = '0123456789abcdef0123456789abcdef';
const WAIT = { timeout: 15_000 };

const seconds = async (presenter: Page): Promise<number> => {
	const [m = 0, s = 0] = (await presenter.locator('.ph-presenter-clock').innerText()).split(':').map(Number);
	return m * 60 + s;
};

/** 떠나려 할 때 문서가 막는지. Playwright 의 WebKit 은 빈 문서도 runBeforeUnload 로는 닫지 않을 때가 있어, 창이 닫히는지로 보지 않는다 */
const blocksLeaving = (page: Page): Promise<boolean> =>
	page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));

/** 자리 3 에서 발표를 시작해 발표자 보기를 열고 다음으로 한 번 넘긴다 */
async function presenting(page: Page, url = ''): Promise<Page> {
	await page.goto(`${url}/decks/demo/present#s=${TOKEN}&at=3`);
	await page.evaluate(() => window.__deck.ready());
	const [presenter] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	await presenter.setViewportSize({ width: 1440, height: 900 });
	await expect(presenter.locator('.ph-presenter-place-now')).toHaveText('1', WAIT);
	await presenter.keyboard.press('PageDown');
	await expect(presenter.locator('.ph-presenter-place-now')).toHaveText('2', WAIT);
	return presenter;
}

test('두 창에서 F5를 눌러도 발표 자리와 시계를 지킨다', async ({ page }) => {
	const presenter = await presenting(page);
	await expect.poll(() => seconds(presenter), WAIT).toBeGreaterThanOrEqual(1);
	const before = await seconds(presenter);
	await checkPresentKeys(page, presenter);
	expect(await seconds(presenter)).toBeGreaterThanOrEqual(before);
});

test('넘긴 뒤에 청중 화면을 닫으려 하면 브라우저가 묻고, 그 전에는 묻지 않는다', async ({ page, context }) => {
	const early = await context.newPage();
	await early.goto('/decks/demo/present');
	await early.evaluate(() => window.__deck.ready());
	expect(await blocksLeaving(early)).toBe(false);
	await early.close();

	await presenting(page);
	expect(await blocksLeaving(page)).toBe(true);
	// 브라우저는 그 화면을 한 번이라도 누른 문서에만 묻는다. 위의 P 가 그 누름이다
	const asked = page.waitForEvent('dialog');
	await page.close({ runBeforeUnload: true });
	const dialog = await asked;
	expect(dialog.type()).toBe('beforeunload');
	await dialog.dismiss();
	expect(page.isClosed()).toBe(false);
	await expect(page).toHaveURL(/&at=4$/);
});

test('닫힌 청중 화면을 발표자 보기의 단추로 다시 열면 자리와 지난 시간이 이어진다', async ({ page, context }) => {
	const presenter = await presenting(page);
	const audience = presenter.locator('.ph-presenter-bar .desk-audience');
	await expect(audience).toHaveText('청중 화면 표시 중', WAIT);
	await expect.poll(() => seconds(presenter), WAIT).toBeGreaterThanOrEqual(2);
	await page.close();
	const again = presenter.getByRole('button', { name: '발표 화면 다시 열기' });
	await expect(again).toBeVisible(WAIT);
	await expect(audience).toHaveText('청중 화면 연결 끊김');
	const before = await seconds(presenter);
	const [stage] = await Promise.all([context.waitForEvent('page'), again.click()]);
	await stage.waitForFunction(() => window.__deck !== undefined);
	await stage.evaluate(() => window.__deck.ready());
	await expect(stage).toHaveURL(/#s=[0-9a-f]{32}&at=4$/);
	await expect(again).toBeHidden(WAIT);
	await expect(audience).toHaveText('청중 화면 표시 중', WAIT);
	await expect(presenter.locator('.ph-presenter-place-now')).toHaveText('2');
	expect(await seconds(presenter)).toBeGreaterThanOrEqual(before);
	await presenter.reload();
	await expect(audience).toHaveText('청중 화면 표시 중', WAIT);
	await stage.reload();
	await stage.evaluate(() => window.__deck.ready());
	await expect(audience).toHaveText('청중 화면 표시 중', WAIT);
	await presenter.keyboard.press('PageDown');
	await expect(stage).toHaveURL(/&at=5$/, WAIT);
});

const rect = (locator: Locator) => locator.evaluate((el) => {
	const { top, bottom, left, right, width, height } = el.getBoundingClientRect();
	return { top, bottom, left, right, width, height };
});

async function expectFocusInside(control: Locator, below?: Locator) {
	await expect(control).toBeFocused();
	const { width, offset } = await control.evaluate((el) => {
		const style = getComputedStyle(el);
		return { width: parseFloat(style.outlineWidth), offset: parseFloat(style.outlineOffset) };
	});
	expect(width).toBeGreaterThanOrEqual(2);
	expect.soft(width + offset, control.toString()).toBeLessThanOrEqual(0);
	if (below) expect((await rect(control)).bottom + width + offset).toBeLessThan((await rect(below)).top);
}

// 글꼴마다 글자의 위아래 여백이 다르므로, 같은 단추를 줄이기 전과 견준다.
const labelOffset = (button: Locator) => button.evaluate((el) => {
	const range = document.createRange();
	range.selectNodeContents(el);
	const text = range.getBoundingClientRect();
	const box = el.getBoundingClientRect();
	return (text.top + text.bottom - box.top - box.bottom) / 2;
});

// 대체 글꼴에 따라 줄바꿈이 달라져도 해당 줄 수에서 단추를 검사한다.
async function expectNoticeLines(notice: Locator, spacing: string, count: number) {
	const lines = await notice.evaluate((el, value) => {
		el.style.letterSpacing = value;
		const style = getComputedStyle(el);
		const textHeight = el.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
		return Math.round(textHeight / parseFloat(style.lineHeight));
	}, spacing);
	expect(lines).toBe(count);
}

for (const [width, height, layout, target] of [[320, 568, 'pair', 176], [440, 844, 'pair', 176], [480, 260, 'focus', 72]] as const) {
	test(`일반 보기 ${width}×${height}에서 분할선을 올려도 안내와 단추가 겹치지 않고 청중 화면을 다시 연다`, async ({ page, context }) => {
		const presenter = await presenting(page);
		await presenter.setViewportSize({ width, height });
		const divider = presenter.getByRole('separator');
		const layoutSelect = presenter.getByRole('combobox', { name: '화면 배치' });
		const work = presenter.locator('.ph-presenter-work');
		const now = presenter.locator('.ph-presenter-now');
		const picture = now.locator('.ph-presenter-frame');
		if (layout === 'focus') {
			await expect(layoutSelect).toHaveValue('cue');
			await presenter.setViewportSize({ width: 640, height: 260 });
			await expect(divider).toHaveAttribute('aria-orientation', 'vertical');
			expect((await rect(work)).height).toBeGreaterThanOrEqual(176);
			await expect(picture.locator('.ph-presenter-frame-doc')).toBeVisible();
			await presenter.setViewportSize({ width, height });
		}
		await expect(divider).toHaveAttribute('aria-orientation', 'horizontal');
		await page.close();
		const again = presenter.getByRole('button', { name: '발표 화면 다시 열기' });
		const notice = presenter.getByRole('status');
		await expect(notice).toHaveText('발표 화면이 닫혔거나 끊겼습니다', WAIT);
		const checkFrame = async () => {
			await expect(picture).toBeVisible();
			const frame = await rect(picture);
			expect(frame.width).toBeGreaterThan(0);
			expect(frame.height).toBeGreaterThan(0);
			for (const control of [now.locator('.ph-presenter-status'), again]) {
				const box = await rect(control);
				const overlapWidth = Math.min(frame.right, box.right) - Math.max(frame.left, box.left);
				const overlapHeight = Math.min(frame.bottom, box.bottom) - Math.max(frame.top, box.top);
				expect(overlapWidth > 0 && overlapHeight > 0, control.toString()).toBe(false);
			}
		};
		const checkButton = async (minHeight: number) => {
			await expect(notice).toBeInViewport({ ratio: 1 });
			await expect(again).toBeInViewport({ ratio: 1 });
			const button = await rect(again);
			const fit = await rect(now.locator('.ph-presenter-fit'));
			expect(button.top).toBeGreaterThanOrEqual((await rect(notice)).bottom);
			expect(button.top).toBeGreaterThanOrEqual(fit.top);
			expect(button.bottom).toBeLessThanOrEqual(fit.bottom);
			expect(button.height).toBeGreaterThanOrEqual(minHeight);
		};
		await checkButton(44);
		if (layout === 'focus') {
			for (const size of [{ width: 568, height: 320 }, { width: 640, height: 260 }]) {
				await presenter.setViewportSize(size);
				await expect(divider).toHaveAttribute('aria-orientation', 'vertical');
				expect((await rect(work)).height).toBeGreaterThanOrEqual(176);
				await checkButton(44);
				await checkFrame();
				await divider.press('Home');
				await expectFocusInside(divider);
			}
			// 좌우 분할의 Home은 폭만 줄인다. 기기마다 다른 머리 띠 높이만큼 창을 맞춰 지금 칸을 176px로 만든다.
			await presenter.setViewportSize({ width: 568, height: 440 });
			await layoutSelect.selectOption(layout);
			await expect(divider).toHaveAttribute('aria-orientation', 'vertical');
			const delta = 176 - (await rect(now)).height;
			if (delta) await presenter.setViewportSize({ width: 568, height: 440 + Math.round(delta) });
			await divider.press('Home');
			await expect(now).toHaveCSS('height', '176px');
			expect((await rect(now)).width).toBeCloseTo(227, 0);
			await expectNoticeLines(notice, '0.2em', 2);
			await checkButton(44);
			await divider.press('Shift+Tab');
			await expectFocusInside(again);
			await notice.evaluate((el) => { el.style.letterSpacing = ''; });
			await presenter.setViewportSize({ width, height });
			await expect(divider).toHaveAttribute('aria-orientation', 'horizontal');
		} else {
			await layoutSelect.selectOption(layout);
		}
		await divider.press('End');
		await checkButton(44);
		const offset = await labelOffset(again);
		// 안내가 두 줄로 뜨던 높이와 단추가 커지는 경계까지 실제로 끈다.
		const dragTo = async (size: number) => {
			const grip = await rect(divider);
			const x = grip.left + grip.width / 2;
			const y = grip.top + grip.height / 2;
			const delta = size - (await rect(now)).height;
			await presenter.mouse.move(x, y);
			await presenter.mouse.down();
			await presenter.mouse.move(x, y + delta, { steps: 2 });
			await presenter.mouse.up();
			expect((await rect(now)).height).toBeCloseTo(size, 1);
		};
		await dragTo(target);
		if (width === 440) {
			// 너비 200px, 높이 176px인 지금 칸에서 두 줄 안내를 그림 아래에 둔다.
			expect((await rect(now)).width).toBeCloseTo(200, 1);
			await expect(notice).toHaveCSS('position', 'absolute');
			await expectNoticeLines(notice, '0.2em', 2);
		}
		await checkButton(layout === 'pair' ? 44 : 31);
		await divider.press('Shift+Tab');
		await expectFocusInside(again);
		expect(await labelOffset(again)).toBeCloseTo(offset, 1);
		await presenter.keyboard.press('Tab');
		await expectFocusInside(divider, presenter.getByRole('button', { name: /노트 글자 작게/ }));
		// 440px 창에서는 두 줄 안내 바로 밑에서, 나머지는 분할선을 맨 위로 올린 뒤 단추를 누른다.
		if (width !== 440) {
			await divider.press('Home');
			await checkButton(31);
		}
		if (width === 320) {
			await expectNoticeLines(notice, '0.06em', 3);
			await checkButton(31);
			await divider.press('Shift+Tab');
			await expectFocusInside(again);
			expect(await labelOffset(again)).toBeCloseTo(offset, 1);
			await dragTo(192);
			await expect(notice).toHaveCSS('position', 'absolute');
			await expectNoticeLines(notice, '0.2em', 3);
			await checkButton(44);
			await notice.evaluate((el) => { el.style.letterSpacing = ''; });
			await checkFrame();
			await divider.press('Home');
		}
		const [stage] = await Promise.all([context.waitForEvent('page'), again.click()]);
		await expect(stage).toHaveURL(/&at=4$/, WAIT);
		await expect(again).toBeHidden(WAIT);
		await presenter.keyboard.press('PageDown');
		await expect(stage).toHaveURL(/&at=5$/, WAIT);
	});
}

async function writeMemo(presenter: Page) {
	await presenter.keyboard.press('r');
	const memo = presenter.getByRole('textbox', { name: '개인 메모' });
	await memo.fill('규칙을 설명한 뒤 잠시 쉬기');
	await memo.press('Control+Enter');
	await expect(memo).toHaveCount(0);
}

async function expectPopupBlocked(presenter: Page, again: Locator) {
	// 방금 누른 키의 효력이 끝난 뒤 스크립트로 누르면 Chrome이 새 창을 거절한다.
	const address = presenter.url();
	await again.evaluate(async (button: HTMLButtonElement) => {
		while (navigator.userActivation.isActive) await new Promise((done) => setTimeout(done, 100));
		button.click();
	});
	expect(presenter.url()).toBe(address);
	expect(presenter.context().pages()).toHaveLength(1);
	await expect(presenter.getByRole('region', { name: '전체 보기' })).toBeVisible();
	await expect(again).toHaveCount(1);
	await expect(again).toBeFocused();
}

test('표시한 장면만 보면서 청중 창을 다시 열면 발표 자리와 따로 살펴보던 메모가 이어진다', async ({ page, context }) => {
	const presenter = await presenting(page);
	await presenter.setViewportSize({ width: 320, height: 568 });
	const current = presenter.locator('.ph-presenter-stop[aria-current]');
	await presenter.locator('.ph-presenter-stop[data-at="2"]').click();
	await expect(current).toHaveAttribute('data-at', '2');
	await writeMemo(presenter);
	await presenter.keyboard.press('PageDown');
	await expect(current).toHaveAttribute('data-at', '3');
	await expect.poll(() => seconds(presenter), WAIT).toBeGreaterThanOrEqual(2);
	const before = await seconds(presenter);
	await presenter.keyboard.press('m');
	await presenter.keyboard.press('o');
	const filter = presenter.getByRole('button', { name: '표시한 장면만' });
	await filter.click();
	await presenter.keyboard.press('ArrowDown');
	const selected = presenter.getByRole('button', { name: /슬라이드 1 · 장면 3.*표시/ });
	await expect(selected).toBeFocused();
	await page.close();
	const again = presenter.getByRole('button', { name: '발표 화면 다시 열기' });
	// 다시 열기가 나타날 때까지 기다리면 실행 취소가 이미 닫힐 수 있다. 끊긴 직후 두 단추가 함께 있을 때 잰다.
	const close = presenter.getByRole('button', { name: '전체 보기 닫기' });
	await expect(close).toBeVisible(WAIT);
	expect(await close.evaluate((el) => {
		const { x, y, width, height } = el.getBoundingClientRect();
		return document.querySelector('.ph-mark-toast button')?.checkVisibility()
			&& el.contains(document.elementFromPoint(x + width / 2, y + height / 2));
	})).toBe(true);
	await expect(again).toBeInViewport({ ratio: 1, ...WAIT });
	await close.click({ trial: true });
	await expect(presenter.locator('.ph-overview .ph-presenter-status')).toHaveText('발표 화면이 닫혔거나 끊겼습니다');
	await expect(selected).toBeFocused();
	await presenter.keyboard.press('Shift+Tab');
	await expect(again).toBeFocused();
	const detail = presenter.locator('.ph-review-detail');
	const scroll = await detail.evaluate((el) => { el.scrollTop = 80; return el.scrollTop; });
	expect(scroll).toBeGreaterThan(0);
	await expectPopupBlocked(presenter, again);
	await expect(detail).toHaveJSProperty('scrollTop', scroll);
	const [stage] = await Promise.all([context.waitForEvent('page'), presenter.keyboard.press('Enter')]);
	await expect(stage).toHaveURL(/&at=3$/, WAIT);
	await expect(again).toBeHidden(WAIT);
	await expect(current).toHaveAttribute('data-at', '3');
	await expect(filter).toHaveAttribute('aria-pressed', 'true');
	await expect(selected).toBeFocused();
	await expect(selected).toHaveAttribute('aria-pressed', 'true');
	await expect(detail).toHaveJSProperty('scrollTop', scroll);
	await expect(presenter.locator('.ph-review-heading')).toContainText('진행도 40%');
	await expect(presenter.locator('.ph-review-entry .ph-mark-memo')).toHaveText('규칙을 설명한 뒤 잠시 쉬기');
	expect(await seconds(presenter)).toBeGreaterThanOrEqual(before);
});

test('390px에서 연결 안내와 그림 높이가 바뀌어도 읽던 메모의 스크롤 위치가 유지된다', async ({ page, context }) => {
	const presenter = await presenting(page);
	await presenter.setViewportSize({ width: 390, height: 844 });
	for (let i = 0; i < 4; i++) {
		await presenter.keyboard.press('m');
		await writeMemo(presenter);
	}
	await presenter.keyboard.press('o');
	await presenter.getByRole('button', { name: '표시한 장면만' }).click();
	await expect(presenter.locator('.ph-review-entry')).toHaveCount(4);
	const toast = presenter.locator('.ph-mark-toast');
	await expect(toast).toBeVisible();
	const detail = presenter.locator('.ph-review-detail');
	await detail.evaluate((el) => { el.scrollTop = 109; });
	await expect(detail).toHaveJSProperty('scrollTop', 109);
	await page.close();
	const again = presenter.getByRole('button', { name: '발표 화면 다시 열기' });
	await expect(again).toBeVisible(WAIT);
	await expect(detail).toHaveJSProperty('scrollTop', 109);
	// 저장 알림이 사라지면 그림 옆의 단추가 아래로 내려간다.
	await expect(toast).toBeHidden(WAIT);
	await expect(detail).toHaveJSProperty('scrollTop', 109);
	const [stage] = await Promise.all([context.waitForEvent('page'), again.click()]);
	await expect(stage).toHaveURL(/&at=4$/, WAIT);
	await expect(again).toBeHidden(WAIT);
	await expect(detail).toHaveJSProperty('scrollTop', 109);
});

async function reopenFromFilter(presenter: Page, filter: Locator, again: Locator) {
	await filter.press('Tab');
	await expect(again).toBeFocused();
	const [stage] = await Promise.all([presenter.context().waitForEvent('page'), presenter.keyboard.press('Enter')]);
	await expect(stage).toHaveURL(/&at=4$/, WAIT);
	await expect(again).toBeHidden(WAIT);
}

test('끊긴 동안 마지막 표시를 취소하고 격자와 빈 목록을 오가면 복구 뒤 필터에 초점이 온다', async ({ page }) => {
	const presenter = await presenting(page);
	await presenter.keyboard.press('m');
	await presenter.keyboard.press('o');
	const filter = presenter.getByRole('button', { name: '표시한 장면만' });
	await filter.click();
	await expect(presenter.locator('.ph-review-group')).toBeFocused();
	// 초점을 둔 동안 실행 취소 단추는 저절로 닫히지 않는다.
	await presenter.getByRole('button', { name: '실행 취소' }).focus();
	await page.close();
	const again = presenter.getByRole('button', { name: '발표 화면 다시 열기' });
	await expect(again).toBeVisible(WAIT);
	await presenter.keyboard.press('Enter');
	await expect(presenter.locator('.ph-review')).toHaveAttribute('data-empty', '');
	await filter.click();
	await expect(presenter.locator('.ph-overview-tile[aria-current]')).toBeFocused();
	await filter.click();
	await expect(filter).toBeFocused();
	await reopenFromFilter(presenter, filter, again);
	await expect(filter).toHaveAttribute('aria-pressed', 'true');
	await expect(filter).toBeFocused();
});

for (const [name, submit] of [['노트에 추가', '추가 저장'], ['수정 요청', '요청 보내기']]) {
	test(`${name} 확인 중 다시 열면 메모를 유지하고 취소에 초점을 둔다`, async ({ page, site }) => {
		const presenter = await presenting(page, site.url);
		await writeMemo(presenter);
		await presenter.keyboard.press('o');
		const filter = presenter.getByRole('button', { name: '표시한 장면만' });
		await filter.click();
		const action = presenter.getByRole('button', { name, exact: true });
		await action.click();
		const cancel = presenter.getByRole('button', { name: '취소', exact: true });
		await expect(cancel).toBeFocused();
		const draft = presenter.locator('.ph-review-text');
		const text = await draft.innerText();
		expect(text).toContain('규칙을 설명한 뒤 잠시 쉬기');
		const region = presenter.locator('.ph-review-region');
		if (name === '수정 요청') {
			await presenter.getByRole('button', { name: '수정할 영역 표시' }).press('Enter');
			await expect(region).toHaveText('①');
		}
		await page.close();
		const again = presenter.getByRole('button', { name: '발표 화면 다시 열기' });
		await expect(again).toBeVisible(WAIT);
		await reopenFromFilter(presenter, filter, again);
		await expect(draft).toHaveText(text);
		await expect(presenter.getByRole('button', { name: submit })).toBeDisabled();
		await expect(presenter.locator('.ph-review-notice')).toContainText('목록으로 돌아가 확인하세요');
		if (name === '수정 요청') await expect(region).toHaveText('①');
		await expect(cancel).toBeFocused();
		await presenter.keyboard.press('Enter');
		await expect(action).toBeFocused();
	});
}

test('전체 보기에서 팝업이 막혀도 키보드로 다시 열면 시계와 살펴보던 칸의 초점이 이어진다', async ({ page, context }) => {
	const presenter = await presenting(page);
	await presenter.keyboard.press('o');
	await presenter.keyboard.press('ArrowRight');
	const tile = presenter.locator('.ph-overview-tile[data-at="5"]');
	await expect(tile).toBeFocused();
	await expect.poll(() => seconds(presenter), WAIT).toBeGreaterThanOrEqual(2);
	const before = await seconds(presenter);
	await page.close();
	await expect(presenter.getByRole('status')).toHaveText('발표 화면이 닫혔거나 끊겼습니다', WAIT);
	const again = presenter.getByRole('button', { name: '발표 화면 다시 열기', exact: true });
	await expect(again).toHaveCount(1);
	await expect(again).toBeInViewport({ ratio: 1 });
	await expect(tile).toBeFocused();
	await presenter.keyboard.press('Shift+Tab');
	await expect(again).toBeFocused();
	await expectPopupBlocked(presenter, again);
	const [stage] = await Promise.all([context.waitForEvent('page'), presenter.keyboard.press('Enter')]);
	await expect(stage).toHaveURL(/&at=4$/, WAIT);
	await expect(again).toHaveCount(0, WAIT);
	await expect(tile).toBeFocused();
	const resumed = await seconds(presenter);
	expect(resumed).toBeGreaterThanOrEqual(before);
	await expect.poll(() => seconds(presenter), WAIT).toBeGreaterThan(resumed);
	await presenter.keyboard.press('Enter');
	await expect(stage).toHaveURL(/&at=5$/, WAIT);
	await expect(presenter.locator('.ph-presenter-place-now')).toHaveText('3', WAIT);
	await stage.keyboard.press('ArrowLeft');
	await expect(stage).toHaveURL(/&at=4$/, WAIT);
	await expect(presenter.locator('.ph-presenter-place-now')).toHaveText('2', WAIT);
});

test('목록에서 같은 덱을 다시 열어도 열려 있던 발표자 보기가 이어진다', async ({ page, context }) => {
	const presenter = await presenting(page);
	await page.close();
	const stage = await context.newPage();
	await stage.goto('/decks/demo/present');
	await stage.evaluate(() => window.__deck.ready());
	await expect(presenter.locator('.ph-presenter')).toHaveAttribute('data-link', 'linked', { timeout: 20_000 });
	await expect(presenter.locator('.ph-presenter-place-now')).toHaveText('1');
	await presenter.keyboard.press('PageDown');
	await expect(stage).toHaveURL(/&at=1$/, WAIT);
	const token = /#s=([0-9a-f]{32})&/.exec(stage.url())?.[1];
	expect(token).not.toBe(TOKEN);
	await expect(presenter).toHaveURL(new RegExp(`#presenter&s=${token}$`));
});
