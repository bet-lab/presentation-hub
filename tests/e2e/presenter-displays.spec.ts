import { expect, test, type Page } from '@playwright/test';
import type { DeckWindow } from '../../src/slices/stage/index.ts';

declare global {
	interface Window {
		__deck: DeckWindow;
	}
}

// Chrome이 실제로 관리하는 두 화면을 쓴다. Playwright가 흉내 내는 고정 뷰포트로는 창의 이동을 볼 수 없다.
test.use({
	launchOptions: { args: ['--screen-info={0,0 1920x1080}{-1600,0 1600x900}', '--window-position=120,80', '--window-size=1150,780'] }
});

const display = (page: Page) => page.evaluate(async () => {
	if (!('getScreenDetails' in window) || typeof window.getScreenDetails !== 'function') throw new Error('화면 정보를 읽을 수 없다');
	const { currentScreen } = await window.getScreenDetails();
	return [currentScreen.left, currentScreen.top];
});

test('P로 연 발표자 창을 슬라이드와 다른 화면에 놓고, 다시 눌러도 같은 문서를 옮긴다', async ({ browser, baseURL }) => {
	const context = await browser.newContext({ baseURL, viewport: null, deviceScaleFactor: undefined });
	try {
		const stage = await context.newPage();
		await stage.goto('/decks/demo/present#s=0123456789abcdef0123456789abcdef&at=4');
		await stage.evaluate(() => window.__deck.ready());
		// CDP 연결을 끊으면 권한도 돌아가므로 이 문맥을 닫을 때까지 둔다.
		const session = await context.newCDPSession(stage);
		const { targetInfo } = await session.send('Target.getTargetInfo');
		await session.send('Browser.grantPermissions', {
			browserContextId: targetInfo.browserContextId, origin: new URL(stage.url()).origin, permissions: ['windowManagement']
		});
		expect(await display(stage)).toEqual([0, 0]);

		const [presenter] = await Promise.all([stage.waitForEvent('popup'), stage.keyboard.press('p')]);
		const view = presenter.locator('main.ph-presenter');
		await expect(view).toHaveAttribute('data-link', 'linked', { timeout: 10_000 });
		await expect.poll(() => display(presenter)).toEqual([-1600, 0]);
		// 배치를 주소에 적은 발표자 창에서 배치를 바꾸면 처음 연 주소와 달라진다.
		const url = new URL(presenter.url());
		url.searchParams.set('layout', 'pair');
		await presenter.goto(url.href);
		await expect(view).toHaveAttribute('data-link', 'linked', { timeout: 10_000 });
		await presenter.getByRole('combobox', { name: '화면 배치' }).selectOption('focus');
		await expect(presenter).toHaveURL(/\?layout=focus#/);
		const original = await presenter.evaluateHandle(() => document);

		// 발표자 창을 청중 쪽으로 끌어다 놓은 뒤 다시 부른다. 새로 불러오면 작성 중이던 노트도 사라진다.
		await presenter.evaluate(() => window.moveTo(200, 100));
		await expect.poll(() => display(presenter)).toEqual([0, 0]);
		await stage.bringToFront();
		await stage.keyboard.press('p');
		await expect.poll(() => display(presenter)).toEqual([-1600, 0]);
		expect(context.pages()).toHaveLength(2);
		expect(await original.evaluate((before) => before === document)).toBe(true);
		await expect(presenter).toHaveURL(/\?layout=focus#/);
		await presenter.keyboard.press('ArrowRight');
		await expect(stage).toHaveURL(/&at=5$/);
	} finally {
		await context.close();
	}
});
