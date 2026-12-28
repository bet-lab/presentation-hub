/** 실제 발표 창, 발표자 보기, 저장 API, 독립된 예제 Git을 함께 대조한다. */
import { expect, type Page } from '@playwright/test';
import { tag, test } from '../helpers/editor-save.ts';

test.describe.configure({ timeout: 150_000 });

const token = '0123456789abcdef0123456789abcdef';
const api = '/api/decks/demo';
const saved = { timeout: 60_000 };
const button = (view: Page, name: string) => view.getByRole('button', { name, exact: true });
const slide = (view: Page) => view.getByRole('textbox', { name: '슬라이드 노트' });
const beat = (view: Page) => view.getByRole('textbox', { name: '2번째 장면 노트' });
const linked = (view: Page) => expect(view.locator('main.ph-presenter')).toHaveAttribute('data-link', 'linked', { timeout: 10_000 });

async function open(stage: Page, base: string, query = '') {
	await stage.goto(base + '/decks/demo/present' + query + '#s=' + token + '&at=1');
	await stage.evaluate(() => window.__deck.ready());
	const [view] = await Promise.all([stage.waitForEvent('popup'), stage.keyboard.press('p')]);
	await linked(view);
	return view;
}

test('발표를 이은 채 장면과 슬라이드 노트를 저장하고 두 창을 차례로 갱신해 지운다', async ({ page, site }) => {
	const view = await open(page, site.url);
	const panel = view.locator('.ph-presenter-notes-body');
	// 한 번 열어 만들어 둔 칸도 노트를 저장한 뒤에는 새 글로 읽힌다.
	await view.keyboard.press('o');
	await expect(view.locator('.ph-overview')).toBeVisible();
	await view.keyboard.press('Escape');
	await view.setViewportSize({ width: 390, height: 844 });
	await button(view, '노트 편집').click();
	await expect(beat(view)).toBeFocused();
	await expect(button(view, '저장')).toBeInViewport({ ratio: 1 });
	await expect(slide(view)).toBeInViewport({ ratio: 0.99 });
	await beat(view).fill('두 번째 장면');
	await slide(view).fill('설명');
	await slide(view).press('Enter');
	await view.keyboard.type('o b w 1.-+');
	await slide(view).press('ArrowLeft');
	await slide(view).press('PageDown');
	const common = '설명\no b w 1.-+';
	await expect(slide(view)).toHaveValue(common);
	await expect(page).toHaveURL(/&at=1$/);
	await page.bringToFront();
	await page.keyboard.press('p');
	await expect(view.context().pages()).toHaveLength(2);
	await expect(slide(view)).toHaveValue(common);
	await view.setViewportSize({ width: 1100, height: 760 });
	await expect(button(view, '저장')).toBeInViewport({ ratio: 1 });

	const [response] = await Promise.all([
		view.waitForResponse((r) => r.url().endsWith(api) && r.request().method() === 'PUT', saved),
		slide(view).press('Control+Enter')
	]);
	expect(response.status()).toBe(204);
	expect(response.request().headers()['if-match']).toBe(tag(site.original));
	const written = structuredClone(site.original);
	written.segments[0].notes = common;
	written.segments[0].beats[0].notes = '두 번째 장면';
	await site.check(written, 'setNotes');
	await expect(panel.locator('.ph-presenter-beat-note')).toHaveText('두 번째 장면');
	await expect(panel.locator('.ph-presenter-note')).toHaveText(common);
	await view.keyboard.press('o');
	await expect(view.locator('.ph-overview-tile[data-at="1"]')).toHaveAccessibleName(/두 번째 장면/);
	await expect(view.locator('.ph-overview-tile[data-at="0"] .ph-overview-note')).toHaveText('설명');
	await view.keyboard.press('Escape');
	await view.keyboard.press('ArrowRight');
	await expect(page).toHaveURL(/&at=2$/);
	await expect(panel).toHaveText(common);
	await expect(view.getByRole('status')).toBeEmpty();
	// 발표자 창을 먼저 다시 열면 발표 창에는 저장 전 판이 남아 있다.
	await view.reload();
	await linked(view);
	await view.keyboard.press('ArrowLeft');
	await expect(page).toHaveURL(/&at=1$/);
	await expect(panel.locator('.ph-presenter-beat-note')).toHaveText('두 번째 장면');
	await button(view, '노트 편집').click();
	await beat(view).fill('');
	await slide(view).fill('');
	await button(view, '저장').click();
	await expect(panel).toHaveText('이 장면에는 노트가 없습니다', saved);
	delete written.segments[0].notes;
	delete written.segments[0].beats[0].notes;
	await site.check(written, 'setNotes', 'setNotes');
	// 이번에는 발표 창을 먼저 다시 연다.
	await page.reload();
	await page.evaluate(() => window.__deck.ready());
	await linked(view);
	await expect(view.getByRole('status')).toBeEmpty();
	await view.keyboard.press('Home');
	await expect(page).toHaveURL(/&at=0$/);
	await button(view, '노트 편집').click();
	await expect(view.locator('.ph-note-field')).toHaveCount(1);
	await slide(view).fill('입력 도중');
	await button(view, '취소').click();
	await expect(panel).toHaveText('이 장면에는 노트가 없습니다');
	await site.check(written, 'setNotes', 'setNotes');
});

test('실패한 노트는 남기고 발표 도중 다른 장으로 넘어가도 고치기 시작한 장에만 저장한다', async ({ page, site }) => {
	const view = await open(page, site.url);
	await button(view, '노트 편집').click();
	await beat(view).fill('원래 자리');
	await view.route('**' + api, (route) => route.request().method() === 'PUT' ? route.abort() : route.continue());
	await button(view, '저장').click();
	await expect(view.getByRole('alert')).toContainText('저장을 확인하지 못했습니다');
	await view.unrouteAll();
	await page.keyboard.press('End');
	await expect(view.locator('.ph-presenter-place-now')).toHaveText('4');
	await expect(view.locator('#ph-presenter-notes-label')).toHaveText('슬라이드 1 노트');
	await expect(beat(view)).toHaveValue('원래 자리');
	await button(view, '저장').click();
	await expect(button(view, '노트 편집')).toBeVisible(saved);
	const written = structuredClone(site.original);
	written.segments[0].beats[0].notes = '원래 자리';
	await site.check(written, 'setNotes');

	await button(view, '노트 편집').click();
	await slide(view).fill('충돌 뒤에도 남긴다');
	// 원문을 읽은 바로 뒤에 외부 저장이 먼저 도착한다.
	await view.route('**' + api, async (route) => {
		if (route.request().method() === 'PUT') {
			const competing = { ...written, title: '다른 창의 수정' };
			const response = await view.request.put(site.url + api, {
				headers: { origin: site.url, 'if-match': tag(written), 'x-deck-operations': 'setDeck' },
				data: competing
			});
			expect(response.status()).toBe(204);
		}
		await route.continue();
	});
	await button(view, '저장').click();
	await expect(view.getByRole('alert')).toContainText('다른 곳에서 덱을 저장했습니다', saved);
	await expect(slide(view)).toHaveValue('충돌 뒤에도 남긴다');
	await site.check({ ...written, title: '다른 창의 수정' }, 'setNotes', 'setDeck');
	await button(view, '취소').click();
	await expect(view.getByRole('status')).toContainText('덱이 바뀌었습니다');
	await view.reload();
	await expect(view.locator('main.ph-presenter')).toHaveAttribute('data-link', 'stale');
	await expect(button(view, '노트 편집')).toHaveCount(0);
});

test('기본 예제 허브의 읽기 전용 덱에는 편집 단추를 보이지 않는다', async ({ page }) => {
	const view = await open(page, '');
	await expect(button(view, '노트 편집')).toHaveCount(0);
	await view.keyboard.press('ArrowRight');
	await expect(page).toHaveURL(/&at=2$/);
});

test('발표 사본과 원문이 일치하는 순간부터 노트를 저장하고 P로 다시 열어 읽는다', async ({ page, site }) => {
	const endpoint = site.url + api;
	const headers = { origin: site.url, 'if-match': tag(site.original), 'x-deck-operations': 'setDeck' };
	const deck = { ...site.original, title: '저장하기 전의 발표' };
	const response = await page.request.post(endpoint + '/present', { headers, data: deck });
	expect(response.status()).toBe(201);
	const { copy } = await response.json();
	const view = await open(page, site.url, '?copy=' + copy);
	await expect(button(view, '노트 편집')).toHaveCount(0);
	expect((await page.request.put(endpoint, { headers, data: deck })).status()).toBe(204);
	await expect(button(view, '노트 편집')).toBeVisible(saved);
	await button(view, '노트 편집').click();
	await beat(view).fill('사본에서 고친 노트');
	await button(view, '저장').click();
	await expect(view.locator('.ph-presenter-beat-note')).toHaveText('사본에서 고친 노트', saved);
	await expect(view).not.toHaveURL(/copy=/);
	await view.close();
	const [again] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	await expect(again.locator('.ph-presenter-beat-note')).toHaveText('사본에서 고친 노트');
	await linked(again);
});

test('허브가 관리하는 실험에서 저장하면 실험 원문만 바뀐다', async ({ page, site }) => {
	await page.goto(site.url + '/decks');
	await page.getByTestId('workspace-menu').click();
	await page.getByRole('menuitem', { name: '새 실험', exact: true }).click();
	await page.getByRole('textbox', { name: '실험 이름' }).fill('script');
	await button(page, '실험 만들기').click();
	const base = site.url + '/w/script';
	await expect(page).toHaveURL(base + '/decks', saved);
	const endpoint = site.url + '/api/w/script/decks/demo';
	const headers = { origin: site.url, 'if-match': tag(site.original), 'x-deck-operations': 'setDeck' };
	const deck = { ...site.original, title: '실험에서 연 발표 사본' };
	const response = await page.request.post(endpoint + '/present', { headers, data: deck });
	expect(response.status()).toBe(201);
	const { copy } = await response.json();
	const view = await open(page, base, '?copy=' + copy);
	await expect(button(view, '노트 편집')).toHaveCount(0);
	expect((await page.request.put(endpoint, { headers, data: deck })).status()).toBe(204);
	await expect(button(view, '노트 편집')).toBeVisible(saved);
	await button(view, '노트 편집').click();
	await slide(view).fill('실험에 남기는 글');
	await button(view, '저장').click();
	await expect(view.locator('.ph-presenter-note')).toHaveText('실험에 남기는 글', saved);
	await view.close();
	const [again] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	await expect(again.locator('.ph-presenter-note')).toHaveText('실험에 남기는 글');
	await linked(again);
	await button(again, '노트 편집').click();
	await slide(again).fill('실험의 새 글');
	await button(again, '저장').click();
	await expect(again.locator('.ph-presenter-note')).toHaveText('실험의 새 글', saved);
	await again.reload();
	await expect(again.locator('.ph-presenter-note')).toHaveText('실험의 새 글');
	await again.close();
	const [latest] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	await expect(latest.locator('.ph-presenter-note')).toHaveText('실험의 새 글');
	await linked(latest);
	await site.check(site.original);
});
