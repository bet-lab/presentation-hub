/** 참고에서 저장한 두 요청을 실제 목록과 대조한다. 클립보드는 운영체제에 쓰기 직전의 글만 받는다. */
import { expect, type Locator, type Page } from '@playwright/test';
import { button, clipboard, SET, test } from '../helpers/library-e2e.ts';
import { saveRequest } from '../helpers/library-requests.ts';
import { NIGHT, openReview, WAIT } from '../helpers/theme-e2e.ts';

const one = '이 요청만 복사';
const both = '열린 요청 전체 2건 복사';
const guide = '에이전트 대화에 붙여 넣어야 작업이 시작됩니다.';
const success = '복사했습니다. 에이전트 대화에 붙여 넣어 주세요.';
const search = (page: Page) => page.getByRole('searchbox', { name: '요청 검색' });
const content = (root: Locator) => root.getByRole('textbox', { name: '에이전트에게 보낼 말' });

/** 알림 연결의 끊김과 복구만 일으킨다. 복구 뒤 목록은 실제 서버에서 다시 읽는다. */
async function preserveSelection(page: Page, dialog: Locator, message: string) {
	const selected = () => content(dialog).evaluate((field: HTMLTextAreaElement) => field.value.slice(field.selectionStart, field.selectionEnd));
	await button(dialog, '문구 전체 선택').click();
	expect(await selected()).toBe(message);
	await page.evaluate(() => window.dispatchEvent(new Event('interrupt-requests')));
	await expect(button(dialog, '다시 복사')).toBeDisabled();
	expect(await selected()).toBe(message);
	await page.evaluate(() => window.dispatchEvent(new Event('resume-requests')));
	await expect(button(dialog, '다시 복사')).toBeEnabled({ timeout: WAIT });
	expect(await selected()).toBe(message);
}

test.use({ hasTouch: true, viewport: { width: 1440, height: 900 } });

test('묶음과 테마에 남긴 요청은 따로 복사하고 검색 결과가 한 건이어도 전체 두 건을 골라 직접 복사한다', async ({ page, library }) => {
	test.setTimeout(300_000);
	const { url } = await library.start();
	const calls = await clipboard(page);
	await page.addInitScript(() => {
		window.EventSource = class extends EventSource {
			constructor(url: string | URL, options?: EventSourceInit) {
				super(url, options);
				if (!new URL(this.url).pathname.endsWith('/events')) return;
				window.addEventListener('interrupt-requests', () => this.dispatchEvent(new Event('error')));
				window.addEventListener('resume-requests', () => this.dispatchEvent(new Event('open')));
			}
		};
	});
	const copy = async (trigger: Locator, title: string) => {
		const count = calls.length;
		await trigger.click();
		const dialog = page.getByRole('dialog', { name: title });
		await expect(dialog).toContainText(success);
		await expect.poll(() => calls).toHaveLength(count + 1);
		await expect(content(dialog)).toHaveValue(calls[count]);
		if (title === '요청 1건 전달') await preserveSelection(page, dialog, calls[count]);
		await page.keyboard.press('Escape');
		await expect(dialog).toHaveCount(0);
		await expect(trigger).toBeFocused();
		return calls[count];
	};
	await page.goto(url + '/library?set=' + SET);
	await button(page, '이 참고로 테마 만들기').click({ timeout: WAIT });
	const set = await saveRequest(page, library.repo.root, { set: SET }, '이 참고로 테마를 만들어 주세요.');
	await expect(set.row).toContainText(guide);
	await expect(set.row.getByRole('button', { name: /복사/ })).toHaveCount(1);
	expect(calls).toHaveLength(0);
	expect(await copy(button(set.row, one), '요청 1건 전달')).toContain('hub request show ' + set.id);
	await set.link.click();
	await expect(button(page, one)).toBeVisible({ timeout: WAIT });
	await expect(page.getByRole('button', { name: /^열린 요청 .*복사$/ })).toHaveCount(0);
	await search(page).fill('다른 단어');
	await expect(page.locator('[data-request-row]')).toHaveCount(0);
	await expect(button(page, '열린 요청 1건 복사')).toBeVisible();

	await openReview(page, url + '/themes?theme=' + NIGHT, NIGHT);
	await button(page, '이 테마 고쳐 줘').click();
	const question = '표의 대비만 높여 주세요.';
	await page.getByRole('textbox', { name: '요청 글', exact: true }).fill(question);
	const theme = await saveRequest(page, library.repo.root, { theme: NIGHT }, question);
	await expect(theme.row).toContainText(guide);
	await expect(button(theme.row, both)).toBeVisible();
	const writes: string[] = [];
	page.on('request', (request) => {
		if (request.method() !== 'GET' && request.url().includes('/requests')) writes.push(request.url());
	});
	const selected = await copy(button(theme.row, one), '요청 1건 전달');
	expect(selected).toContain('hub request show ' + theme.id);
	expect(selected).not.toContain(set.id);
	const combined = await copy(button(theme.row, both), '열린 요청 전체 2건 전달');
	expect(combined).toContain('hub request show ' + theme.id);
	expect(combined).toContain('hub request show ' + set.id);

	await page.setViewportSize({ width: 390, height: 844 });
	await theme.link.click();
	await search(page).fill('대비만');
	await expect(page.locator('[data-request-row]')).toHaveCount(1, { timeout: WAIT });
	await page.locator(`[data-request-select="${theme.id}"]`).click();
	const detail = page.locator('[data-request-detail]');
	await expect(detail).toContainText(guide);
	const single = button(detail, one);
	expect((await single.boundingBox())?.height).toBeGreaterThanOrEqual(44);
	const filtered = await copy(single, '요청 1건 전달');
	expect(filtered).toContain('hub request show ' + theme.id);
	expect(filtered).not.toContain(set.id);

	// 첫 번만 거절한다. 다음 시도에는 문서에 설치한 클립보드가 같은 글을 받아야 한다.
	await page.evaluate(() => {
		Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
			async writeText() {
				Reflect.deleteProperty(navigator, 'clipboard');
				throw new DOMException('복사 거부', 'NotAllowedError');
			}
		} });
	});
	await button(page, both).click();
	const dialog = page.getByRole('dialog', { name: '열린 요청 전체 2건 전달' });
	await expect(dialog).toContainText('직접 복사해 주세요.');
	await expect(content(dialog)).toBeFocused();
	await expect(content(dialog)).toHaveJSProperty('scrollTop', 0);
	const message = await content(dialog).inputValue();
	expect(message).toContain('hub request show ' + theme.id);
	expect(message).toContain('hub request show ' + set.id);
	await page.setViewportSize({ width: 320, height: 680 });
	await expect.poll(() => dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
	await preserveSelection(page, dialog, message);
	await button(dialog, '다시 복사').click();
	await expect(dialog).toContainText(success);
	expect(calls).toHaveLength(5);
	expect(calls.at(-1)).toBe(message);
	await button(dialog, '닫기').click();
	await expect(detail).toBeVisible();
	expect(writes).toEqual([]);
});
