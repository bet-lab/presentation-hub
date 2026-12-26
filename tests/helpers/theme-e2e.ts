/** 견주기 화면의 공개 예제와 이미지·무대의 준비 조건. */
import { expect, type Page } from '@playwright/test';
import { button, loaded } from './library-e2e.ts';

export const PAPER = 'paper-register';
export const NIGHT = 'night-field';
export const WAIT = 45_000;

/** 테마 이름과 출처 이름이 겹쳐도 해당 행만 찾는다. */
export const row = (page: Page, id: string) => page.locator(`[data-theme-row="${id}"]`);
/** 출처 그림은 격자와 확대에 같은 순서로 실린다. 격자와 나란히에서는 한 줄로 접혀 있다. */
export const sources = (page: Page, id: string) => page.locator(`[data-sources="${id}"]`);
export const unfold = (page: Page, id: string) => sources(page, id).locator('[data-unfold]');
export const sourceLinks = (page: Page, id: string) => sources(page, id).locator('[aria-haspopup="dialog"]');
/** 확대 중에는 취향 캔버스의 iframe을 덱으로 세지 않는다. */
export const stage = (page: Page) => page.locator('iframe[src*="/capture?"]');
/** 보이는 번호는 1부터, 옵션 값은 0부터다. */
export const stop = (page: Page) => page.getByRole('combobox', { name: '정지 자리 선택' });

/** 첫 화면은 견본 표지다. 두 후보의 장표와 출처를 해독한 뒤에만 기준 그림을 찍는다. */
export async function firstGrid(page: Page) {
	await expect(stop(page).locator('option')).toHaveCount(8, { timeout: WAIT });
	await expect(stop(page)).toHaveValue('0');
	await expect(button(page, '격자')).toHaveAttribute('aria-pressed', 'true');
	const columns = page.viewportSize()?.width === 1100 ? 4 : 5;
	for (const id of [PAPER, NIGHT]) {
		await loaded(row(page, id).locator('[data-stop] img'), columns);
		await expect(unfold(page, id)).toContainText('출처 ' + (id === PAPER ? 3 : 4) + ' ', { timeout: WAIT });
	}
	await expect(cell(page, PAPER, 0)).toHaveAttribute('aria-current', 'true');
	await expect(page.locator('[data-stop][aria-current="true"]')).toHaveCount(1);
	await expect(page.locator('[data-review]:visible')).toHaveCount(1);
	await expect(review(page, PAPER)).toBeVisible();
	await expect(stage(page)).toHaveCount(0);
}

/** 견주기 주소의 덱·묶음과 고른 테마의 판정. */
export const deck = (page: Page) => page.getByRole('combobox', { name: '비교할 덱' });
export const group = (page: Page) => page.getByRole('combobox', { name: '묶음', exact: true });
export const choose = (page: Page, id: string) => page.locator(`[data-choose="${id}"]`);
export const review = (page: Page, id = PAPER) => page.locator(`[data-review="${id}"]`);
export const cell = (page: Page, id: string, at: number) => row(page, id).locator(`[data-stop="${at}"]`);

/** 판정 칸은 한 줄로 접혀 있다. 이유·상태·메모와 요청까지 편다. */
export async function unfoldReview(page: Page, id = PAPER) {
	const fold = review(page, id).locator('[data-fold]');
	if (await fold.getAttribute('aria-expanded', { timeout: WAIT }) === 'false') await fold.click();
}

/** 판정을 쓸 수 있고 출처까지 읽은 화면을 연다. 화면을 열자마자 누르는 시험은 이 함수로 연다. */
export async function openReview(page: Page, url: string, id = PAPER) {
	await page.goto(url);
	await unfoldReview(page, id);
	await expect(review(page, id).getByRole('textbox', { name: '메모' })).toBeEditable({ timeout: WAIT });
	await expect(sources(page, id).getByRole('button').first()).toBeVisible({ timeout: WAIT });
}

/** 선택 표시만 바뀌고 이전 무대가 남은 경우를 잡는다. */
export async function readyStage(page: Page, id: string, at: number) {
	await expect(stop(page)).toHaveValue(String(at));
	const frame = page.locator('[data-stage="ready"] iframe');
	await expect(frame).toBeVisible({ timeout: WAIT });
	await expect(stage(page)).toHaveCount(1);
	const root = frame.contentFrame().locator('.ph-stage:not([inert]) .ph-theme');
	await expect(root).toHaveAttribute('data-theme', id);
	return root;
}
