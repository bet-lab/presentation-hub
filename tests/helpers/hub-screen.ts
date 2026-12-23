/** 허브 화면을 누르거나 재기 전에 기다릴 것들이다. */
import { expect, type Page } from '@playwright/test';

/** 허브 틀의 하이드레이션이 끝날 때까지 기다린다(찾기 단추에 수정자 글자가 붙으면 끝난 것이다). 그 전에 누른 키는 아무도 듣지 않는다. */
export const hydrated = (page: Page): Promise<void> =>
	expect(page.locator('[data-slot="sidebar"] [data-slot="kbd"]').first()).toBeVisible({ timeout: 45_000 });

/**
 * 좁은 화면에서 하이드레이션이 끝날 때까지 기다린다. 찾기 단추가 시트 안에 있어 보이지 않는다. 서버는 화면 폭을 모르고 붙박이
 * 사이드바를 그리므로(CSS 가 가린다), 그것이 없어지면 끝난 것이다
 */
export const hydratedNarrow = (page: Page): Promise<void> =>
	expect(page.locator('[data-slot="sidebar-container"]')).toHaveCount(0, { timeout: 45_000 });

/**
 * 화면에서 끝이 있는 움직임(대화창이 열리는 움직임 등)이 모두 끝날 때까지 기다린다. 도중의 불투명도로 대비를 재지 않게 한다.
 * 끝없이 도는 움직임은 기다리지 않는다
 */
export const settled = (page: Page): Promise<void> =>
	page.evaluate(async () => {
		const finite = document.getAnimations().filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity);
		await Promise.all(finite.map((animation) => animation.finished.catch(() => undefined)));
	});
