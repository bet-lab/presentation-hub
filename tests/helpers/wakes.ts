import type { Page } from '@playwright/test';

// 문서가 청해 받은 화면 켜 두기(Screen Wake Lock)를 적는다. 받아 주는 것은 진짜 브라우저다.

declare global {
	interface Window {
		__wakes?: WakeLockSentinel[];
	}
}

/** 새 문서마다 받은 켜 두기를 차례로 적게 한다. 문서를 열기 전에 부른다 */
export async function recordWakes(page: Page): Promise<void> {
	await page.addInitScript(() => {
		// 빈 문서(about:blank)에는 이 길이 없다
		if (!('wakeLock' in navigator)) return;
		const wakes: WakeLockSentinel[] = [];
		window.__wakes = wakes;
		// navigator.wakeLock 에 얹은 함수는 WebKit 이 쓰지 않는 그 객체를 치울 때 함께 사라진다. 그래서 prototype 에 얹는다
		const { request } = WakeLock.prototype;
		WakeLock.prototype.request = async function (type) {
			const hold = await request.call(this, type);
			wakes.push(hold);
			return hold;
		};
	});
}

/** 지금 문서가 받은 켜 두기마다 아직 이어지는지, 받은 차례대로 */
export const wakes = (page: Page): Promise<boolean[]> => page.evaluate(() => (window.__wakes ?? []).map((hold) => !hold.released));
