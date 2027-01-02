import type { StageEffects } from './effects.client.ts';

// 발표하는 동안 기기의 화면을 켜 둔다. 노트북은 배터리로 쓰면 입력이 없는 지 2분 만에도 화면을 끈다. 한 화면에 머물며 길게 말하거나
// 질문을 받을 때 프로젝터까지 꺼지면 안 된다.
// 브라우저의 켜 두기(Screen Wake Lock)는 문서가 보이는 동안만 이어진다. 문서가 숨으면 브라우저가 거두므로 다시 보일 때 또 청한다.
// 끝난 발표의 창을 열어 둔 채 자리를 떠도 화면이 밤새 켜져 있지 않게, 마지막으로 쓴 지 SCREEN_AWAKE_MS 가 지나면 놓는다. 다시 쓰면 또
// 청한다. 덱이 움직이거나, 발표자가 이 문서에서 키나 마우스를 누르거나, 발표자 보기가 명령을 보내거나, 다른 창에 있다가 이 창으로 돌아오면
// 쓴 것이다. 그래서 덱을 일찍 열어 두고 다른 일을 하다 돌아와도, 첫 화면에서 말을 시작하는 동안 켜 둔다.
// 브라우저가 거절하거나 이 길이 없어도 발표는 그대로다. 거절되면 다음에 쓸 때 다시 청한다. Safari 는 사용자가 그 문서에서 무엇을 누른
// 뒤에만 받아 주므로, 막 연 문서의 첫 청은 거절되고 처음 누를 때 받는다.

/** 마지막으로 쓴 뒤 화면을 켜 두는 시간(ms). 발표 전에 첫 화면을 띄워 두는 시간과 질문을 받는 시간보다 길게 잡았다 */
export const SCREEN_AWAKE_MS = 3_600_000;

/** 브라우저가 받아 준 켜 두기 하나. 문서가 숨으면 브라우저가 스스로 거두어 released 가 참이 된다 */
export type WakeHold = { readonly released: boolean; release(): Promise<void> };

/** 기기의 화면을 켜 두는 길 */
export type ScreenWake = {
	/** 이 브라우저가 화면을 켜 둘 수 있다 */
	supported(): boolean;
	/** 켜 두기를 청한다. 브라우저가 받아 주지 않으면 거절한다 */
	request(): Promise<WakeHold>;
};

/** 브라우저의 Screen Wake Lock 으로 만든 길 */
export function navigatorWake(nav: Navigator): ScreenWake {
	return {
		supported: () => 'wakeLock' in nav,
		request: async () => nav.wakeLock.request('screen')
	};
}

export type ScreenAwake = {
	/** 발표자가 쓰고 있다. 켜 두는 시간을 처음부터 다시 재고, 쥔 것이 없으면 청한다 */
	renew(): void;
	close(): void;
};

/** 발표 문서의 화면을 켜 두는 일을 맡는다 */
export function keepScreenAwake(o: {
	doc: Document;
	effects: Pick<StageEffects, 'after' | 'hidden' | 'onVisibilityChange'>;
	wake: ScreenWake;
	looping?(): boolean;
}): ScreenAwake {
	if (!o.wake.supported()) return { renew: () => {}, close: () => {} };
	let held: WakeHold | null = null;
	let asking = false;
	/** 켜 두는 시간을 재는 타이머를 거두는 함수. 없으면 켜 둘 때가 아니다 */
	let cancelLimit: (() => void) | null = null;
	const wanted = (): boolean => cancelLimit !== null;
	const holding = (): boolean => held !== null && !held.released;
	const letGo = (hold: WakeHold | null): void => {
		hold?.release().catch(() => undefined);
	};
	const ask = async (): Promise<void> => {
		if (!wanted() || asking || holding() || o.effects.hidden()) return;
		asking = true;
		const hold = await o.wake.request().catch(() => null);
		asking = false;
		// 답을 기다리는 사이에 시간이 다 됐거나 닫혔으면 받은 것을 놓는다
		if (wanted()) held = hold;
		else letGo(hold);
	};
	const rest = (): void => {
		cancelLimit?.();
		cancelLimit = null;
		letGo(held);
		held = null;
	};
	const renew = (): void => {
		cancelLimit?.();
		cancelLimit = o.effects.after(SCREEN_AWAKE_MS, () => o.looping?.() ? renew() : rest());
		void ask();
	};
	const stopVisibility = o.effects.onVisibilityChange(() => {
		if (!o.effects.hidden()) renew();
	});
	const key = (event: KeyboardEvent): void => {
		if (!event.repeat) renew();
	};
	// 전체화면 단추나 장면의 입력 칸처럼 덱을 넘기지 않는 것도 센다. 누른 요소가 사건을 멈춰도 놓치지 않게 문서에서 먼저 듣는다. 손가락은
	// 뗀 뒤에야 사용자가 누른 것으로 치므로(HTML 표준의 user activation) click 도 듣는다
	o.doc.addEventListener('keydown', key, true);
	o.doc.addEventListener('pointerdown', renew, true);
	o.doc.addEventListener('click', renew, true);
	// 가려지지 않은 창으로 돌아오면 가시성은 그대로이고 창에 초점만 온다. 요소의 초점은 창까지 올라오지 않는다
	const view = o.doc.defaultView;
	view?.addEventListener('focus', renew);
	return {
		renew,
		close: () => {
			stopVisibility();
			o.doc.removeEventListener('keydown', key, true);
			o.doc.removeEventListener('pointerdown', renew, true);
			o.doc.removeEventListener('click', renew, true);
			view?.removeEventListener('focus', renew);
			rest();
		}
	};
}
