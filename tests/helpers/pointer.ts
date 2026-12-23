/** 누르고 있는 사이에 화면이 바뀌는 경우를 시험한다. */
import type { Locator, Page } from '@playwright/test';

/** 그 요소의 한가운데를 누른 채로 둔다. 놓기는 호출한 쪽이 page.mouse.up()으로 한다. */
export async function press(page: Page, target: Locator) {
	await target.scrollIntoViewIfNeeded();
	const box = await target.boundingBox();
	if (!box) throw new Error('누를 자리를 찾지 못했습니다.');
	await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
	await page.mouse.down();
}
