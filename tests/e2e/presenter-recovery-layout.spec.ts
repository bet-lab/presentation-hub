import { expect, test, type Page } from '@playwright/test';

test.use({ hasTouch: true });

const button = (view: Page, name: string) => view.getByRole('button', { name, exact: true });

async function mark(page: Page) {
	await page.goto('/decks/demo/present#s=0123456789abcdef0123456789abcdef&at=2');
	await page.evaluate(() => window.__deck.ready());
	const [view] = await Promise.all([page.waitForEvent('popup'), page.keyboard.press('p')]);
	await view.setViewportSize({ width: 320, height: 568 });
	await expect(button(view, '표시')).toBeEnabled();
	await view.keyboard.press('m');
	await expect(button(view, '실행 취소')).toBeVisible();
	return view;
}

/** 알림이 사라진 다음에 머리줄을 재면 가림을 놓친다. 두 영역을 한 번에 잰다. */
async function checkToast(view: Page) {
	const toast = view.locator('.ph-mark-toast:not([hidden])');
	await expect(toast).toBeVisible();
	expect(await toast.evaluate((el) => {
		const head = document.querySelector('.ph-review-head');
		const box = el.getBoundingClientRect();
		if (!head || !box.height || box.top < 0 || box.bottom > head.getBoundingClientRect().top) return false;
		const controls = document.querySelectorAll('.ph-review-head button:not([hidden]), .ph-mark-toast button:not([hidden])');
		return Array.from(controls).every((control) => {
			const { x, y, width, height } = control.getBoundingClientRect();
			return control.contains(document.elementFromPoint(x + width / 2, y + height / 2));
		});
	})).toBe(true);
}

for (const review of [false, true]) {
	test(`터치 화면에서 ${review ? '표시 모음' : '전체 보기'}의 글꼴이 넓어도 안내 옆 단추로 청중 창을 다시 연다`, async ({ page, context }) => {
		const view = await mark(page);
		await view.keyboard.press('o');
		const filter = button(view, '표시한 장면만');
		if (review) await filter.tap();
		// 초점이 머무르는 동안에는 실행 취소가 저절로 사라지지 않는다.
		const undo = button(view, '실행 취소');
		await undo.focus();
		await page.close();
		const again = button(view, '발표 화면 다시 열기');
		await expect(again).toBeVisible({ timeout: 15_000 });
		await expect(undo).toBeFocused();
		await checkToast(view);
		await undo.blur();

		// 기기마다 대체 글꼴이 달라도 예전 줄바꿈 경계인 136px를 넘기도록 자간도 넓힌다.
		await view.addStyleTag({ content: `
			.ph-review-head { font-family: monospace; }
			.ph-review-head .ph-presenter-reopen { letter-spacing: 0.05em; }
		` });
		for (const [width, height] of [[320, 568], [390, 844], [480, 260], [880, 760], [881, 760], [1100, 760]] as const) {
			await view.setViewportSize({ width, height });
			const box = await again.evaluate((el) => {
				const status = document.querySelector('.ph-review-head .ph-presenter-status');
				if (!status) throw new Error('연결 안내가 없다');
				const a = status.getBoundingClientRect();
				const b = el.getBoundingClientRect();
				return { width: b.width, height: b.height, gap: b.left - a.right, offset: Math.abs(a.top + a.height / 2 - b.top - b.height / 2) };
			});
			expect(box.width, String(width)).toBeGreaterThan(136);
			expect(box.height).toBeGreaterThanOrEqual(44);
			expect(box.gap).toBeGreaterThanOrEqual(0);
			expect(box.offset).toBeLessThan(1);
			await expect(again).toBeInViewport({ ratio: 1 });
		}
		await view.setViewportSize(review ? { width: 320, height: 568 } : { width: 1100, height: 760 });
		const [stage] = await Promise.all([context.waitForEvent('page'), again.tap()]);
		await expect(stage).toHaveURL(/&at=2$/);
		await expect(again).toBeHidden();
		await expect(filter).toHaveAttribute('aria-pressed', String(review));
		await expect(view.locator(review ? '.ph-review-group' : '.ph-overview-tile[data-at="2"]')).toBeFocused();
	});
}

for (const state of ['waiting', 'stale']) {
	test(`${state === 'waiting' ? '청중 창을 기다릴' : '카드가 만료됐을'} 때도 메모 저장 알림이 전체 보기 닫기를 가리지 않는다`, async ({ page }) => {
		const view = await mark(page);
		await page.close();
		if (state === 'stale') {
			await view.route('**/decks/demo/card?input=*', (route) => {
				const url = new URL(route.request().url());
				url.searchParams.set('input', 'f'.repeat(64));
				return route.continue({ url: url.href });
			}, { times: 1 });
			await view.setViewportSize({ width: 1100, height: 760 });
		}
		await view.reload();
		await expect(view.locator('main')).toHaveAttribute('data-link', state);
		await view.keyboard.press('o');
		await button(view, '표시한 장면만').tap();
		await button(view, '메모 추가').tap();
		const memo = view.getByRole('textbox', { name: '개인 메모' });
		await memo.fill('규칙을 설명한 뒤 잠시 쉬기');
		await memo.press('Control+Enter');
		await expect(view.locator('.ph-mark-toast')).toHaveText(/개인 메모를 저장했습니다/);
		await checkToast(view);
		await button(view, '전체 보기 닫기').tap();
		await expect(view.locator('.ph-overview')).toBeHidden();
	});
}
