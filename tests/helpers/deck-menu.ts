/** 덱 카드와 표의 줄에 있는 메뉴를 연다. */
import { expect, type Locator, type Page } from '@playwright/test';

/** 덱 제목으로 메뉴 단추를 찾는다. */
export const deckMenu = (within: Page | Locator, title: string) =>
	within.getByRole('button', { name: title + ' 메뉴', exact: true });

/** 메뉴를 열고 그 항목을 돌려준다. 쓰기 권한을 읽는 중이면 항목이 켜지기를 부르는 쪽이 기다린다. */
export async function deckMenuItem(page: Page, title: string, item: '복제' | '삭제', within: Page | Locator = page) {
	await deckMenu(within, title).click();
	const found = page.getByRole('menuitem', { name: item, exact: true });
	await expect(found).toBeVisible();
	return found;
}
