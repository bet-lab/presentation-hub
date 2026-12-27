/** 덱 카드와 표의 줄에 있는 메뉴를 연다. */
import { expect, type Locator, type Page } from '@playwright/test';

/** 덱 제목으로 메뉴 단추를 찾는다. */
export const deckMenu = (within: Page | Locator, title: string) =>
	within.getByRole('button', { name: title + ' 메뉴', exact: true });

/** 키보드로 메뉴를 연다. 작업 공간에서는 쓰기 권한을 읽기 전에 단추가 꺼져 있어 눌러도 열리지 않는다. */
export async function pressDeckMenu(within: Page | Locator, title: string): Promise<void> {
	const menu = deckMenu(within, title);
	await expect(menu).toBeEnabled({ timeout: 45_000 });
	await menu.press('Enter');
}

type Item = '복제' | '파일 이름 바꾸기…' | '오프라인 파일 받기…' | '에이전트용 주소 복사' | '삭제';

/** 메뉴를 열고 그 항목을 돌려준다. 쓰기 권한을 읽는 중이면 항목이 켜지기를 부르는 쪽이 기다린다. */
export async function deckMenuItem(page: Page, title: string, item: Item, within: Page | Locator = page) {
	await deckMenu(within, title).click();
	const found = page.getByRole('menuitem', { name: item, exact: true });
	await expect(found).toBeVisible();
	return found;
}
