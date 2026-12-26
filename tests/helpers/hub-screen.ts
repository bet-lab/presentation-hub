/** 허브 화면을 누르거나 재거나 바꾸기 전에 기다릴 것들이다. */
import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, type Request } from '@playwright/test';

/** 허브 틀의 하이드레이션이 끝날 때까지 기다린다(찾기 단추에 수정자 글자가 붙으면 끝난 것이다. 접힌 사이드바와 손가락 화면에서는 붙어도 보이지 않는다). 그 전에 누른 키는 아무도 듣지 않는다. */
export const hydrated = (page: Page): Promise<void> =>
	expect(page.locator('[data-slot="sidebar"] [data-slot="kbd"]').first()).toBeAttached({ timeout: 45_000 });

/**
 * 좁은 화면에서 하이드레이션이 끝날 때까지 기다린다. 찾기 단추가 시트 안에 있어 보이지 않는다. 서버는 화면 폭을 모르고 붙박이
 * 사이드바를 그리므로(CSS 가 가린다), 그것이 없어지면 끝난 것이다
 */
export const hydratedNarrow = (page: Page): Promise<void> =>
	expect(page.locator('[data-slot="sidebar-container"]')).toHaveCount(0, { timeout: 45_000 });

/**
 * 화면에서 끝이 있는 움직임(대화창이 열리는 움직임 등)이 모두 끝날 때까지 기다린다. 도중의 불투명도로 대비를 재지 않게 한다.
 * 끝없이 도는 움직임은 기다리지 않는다. 접힌 details의 안처럼 그리지 않는 자리의 움직임도 나아가지 않으므로 기다리지 않는다
 */
export const settled = (page: Page): Promise<void> =>
	page.evaluate(async () => {
		const moving = ({ playState, effect }: Animation) => playState === 'running' && effect?.getComputedTiming().endTime !== Infinity &&
			!(effect instanceof KeyframeEffect && effect.target?.checkVisibility() === false);
		while (document.getAnimations().some(moving)) await new Promise(requestAnimationFrame);
	});

/**
 * 움직임이 끝난 허브 화면에서 axe 위반을 모은다. 대화창이 열리거나 단추가 켜지는 도중의 불투명도로 대비를 재면 멀쩡한 화면도
 * 걸린다. 늦게 온 응답이 검사하는 사이에 화면을 바꿀 수 있으므로, 재는 동안 움직임이 시작됐으면 그 결과를 버리고 다시 잰다.
 * 플레이어 iframe의 안(장면이 그린 내용)은 내용 리포의 것이라 빼고, iframe 요소 자체(이름, 숨김, 초점)만 본다
 */
export async function axe(page: Page, within?: string) {
	const builder = new AxeBuilder({ page }).options({ iframes: false });
	if (within) builder.include(within);
	const moves = await page.evaluateHandle(() => {
		const seen = { count: 0 };
		for (const type of ['transitionrun', 'animationstart']) document.addEventListener(type, () => { seen.count += 1; }, true);
		return seen;
	});
	for (let left = 10; left > 0; left -= 1) {
		const before = await moves.evaluate((seen) => seen.count);
		await settled(page);
		const { violations } = await builder.analyze();
		// 막 시작한 움직임은 다음 프레임에 알린다
		const after = await moves.evaluate((seen) => new Promise<number>((resolve) => {
			requestAnimationFrame(() => requestAnimationFrame(() => resolve(seen.count)));
		}));
		if (before === after) return violations;
	}
	throw new Error('검사하는 동안 화면이 계속 움직여 접근성을 재지 못했다');
}

/**
 * 화면이 이 주소로 보내는 조회를 지켜본다. 돌려준 함수는 떠 있는 조회가 모두 끝날 때까지 기다린다. 떠 있는 조회는 그 사이에
 * 바꾼 것까지 읽어 올 수 있으므로, 다음 조회가 읽어야 하는 변경은 이것을 기다린 뒤에 한다
 */
export function readsOf(page: Page, path: string): () => Promise<void> {
	const open = new Set<Request>();
	page.on('request', (request) => { if (new URL(request.url()).pathname === path) open.add(request); });
	page.on('requestfinished', (request) => { open.delete(request); });
	page.on('requestfailed', (request) => { open.delete(request); });
	return () => expect.poll(() => open.size, { timeout: 20_000 }).toBe(0);
}

/**
 * 화면이 다음에 보내는 쓰기 요청이 허브에 닿기 직전에 `change`를 한다. 허브는 바깥 변경을 곧바로 알아채 화면의 저장 단추를 잠그므로,
 * 누르기 전에 바꾸면 저장을 보내지 못할 때가 있다. 보낸 저장이 막히는 것을 보는 시험은 이것으로 순서를 정한다
 */
export async function onNextWrite(page: Page, change: () => Promise<void>): Promise<void> {
	let waiting = true;
	await page.route('**/api/**', async (route) => {
		if (waiting && !['GET', 'HEAD'].includes(route.request().method())) {
			waiting = false;
			await change();
		}
		await route.fallback();
	});
}
