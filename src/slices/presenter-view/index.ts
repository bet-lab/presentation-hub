// 발표자 보기의 공개 면. 배선은 문서의 뿌리, 창, 발표 화면과 잇는 함수만 넘긴다.
// 이 슬라이스는 문서의 부트 값을 읽어 모드가 presenter 일 때만 그린다. 다른 모드의 문서에서는 아무것도 하지 않는다.
import { NotPresenter, PresenterBootRejected, PresenterUnopened } from './boot.model.ts';
import { readPresenterBoot } from './boot.wire.ts';
import { showUnopened } from './unopened.client.ts';
import { startView, type LinkPort, type LinkState } from './view.client.ts';

export { readPresenterBoot } from './boot.wire.ts';
export type { PresenterBootJson, PresenterStopJson } from './boot.wire.ts';
export type { LinkAction, LinkPort, LinkState } from './view.client.ts';

export type PresenterViewOptions = {
	/** 발표 화면과 잇는다(presenter-link 의 발표자 보기 쪽) */
	connect(onState: (state: LinkState) => void): LinkPort;
};

/** 문서가 발표자 보기면 root 에 그리고 발표 화면과 잇는다. 부트 값의 꼴이 틀리면 던진다(서버와 플레이어가 어긋났다) */
export function startPresenterView(root: HTMLElement, win: Window, o: PresenterViewOptions): void {
	const doc = root.ownerDocument;
	const boot = readPresenterBoot(doc.getElementById('ph-boot')?.textContent ?? null, doc.URL);
	if (boot instanceof NotPresenter) return;
	if (boot instanceof PresenterBootRejected) {
		throw new Error(`발표자 보기의 부트 값을 읽지 못했다: ${boot.fields.map((field) => field.text).join(', ')}`);
	}
	if (boot instanceof PresenterUnopened) {
		showUnopened(root, boot);
		return;
	}
	startView(root, boot, {
		connect: o.connect,
		now: () => win.performance.now(),
		every: (ms, tick) => {
			const timer = win.setInterval(tick, ms);
			return () => win.clearInterval(timer);
		}
	});
}
