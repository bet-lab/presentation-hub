// 발표자 보기의 공개 면. 배선은 문서의 뿌리, 창, 발표 화면과 잇는 함수와 허브에서 쓰는 핀 도구를 넘긴다.
// 이 슬라이스는 문서의 부트 값을 읽어 모드가 presenter 일 때만 그린다. 다른 모드의 문서에서는 아무것도 하지 않는다.
import { NotPresenter, PresenterBootRejected, PresenterUnopened } from './boot.model.ts';
import { connectBakedFrame } from './baked-frame.client.ts';
import { readBakedPresenter, readPresenterBoot } from './boot.wire.ts';
import { watchDeckInput } from './input.client.ts';
import { markRequests } from './mark-request.client.ts';
import { connectNoteAgent } from './note-agent.client.ts';
import { mountNoteRequests } from './note-request-panel.client.ts';
import { noteStore } from './notes-store.client.ts';
import { browserMemory } from './memory.client.ts';
import { fetchPictures } from './pictures.client.ts';
import { createLiveReview } from './review-live.client.ts';
import { reviewStore } from './review-store.client.ts';
import type { RequestPins } from './review-pins.client.ts';
import { showUnopened } from './unopened.client.ts';
import { startView, type ViewOptions } from './view.client.ts';

export { presentationKeys } from './shortcuts.client.ts';
export { readPresenterBoot } from './boot.wire.ts';
export { serveBakedFrame } from './baked-frame.client.ts';
export type { FrameDeck } from './frame.client.ts';
export type { BakedPresenterJson, PresenterBootJson, PresenterStopJson } from './boot.wire.ts';
export type { LinkAction, LinkPort, LinkState, Trace } from './view.client.ts';

export type PresenterViewOptions = {
	requestPins?: RequestPins | undefined;
	/** 발표 화면과 잇는다(presenter-link 의 발표자 보기 쪽) */
	connect: ViewOptions['connect'];
	createDrawing?: ViewOptions['createDrawing'];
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
	const writer = noteStore(win, boot);
	const requests = markRequests(win, boot, writer);
	const close = startView(root, boot, {
		...viewOptions(win, o), writer,
		agent: writer && ((view) => connectNoteAgent(win, boot, writer, view, mountNoteRequests)),
		markHistory: (book) => reviewStore(win, boot, book, requests),
		liveReview: (parts) => createLiveReview(parts, requests, o.requestPins),
		watchInput: (notify) => watchDeckInput(win, boot.frame, notify, writer),
		loadPicture: boot.pictures === null ? undefined : fetchPictures(win, boot.pictures, writer?.comparison)
	});
	win.addEventListener('pagehide', (event) => {
		if (!event.persisted) close();
	});
}

/** 구운 덱에서는 열려 있는 문서의 주소만으로 두 미리보기를 띄운다. */
export function startBakedPresenterView(root: HTMLElement, win: Window, data: unknown, o: PresenterViewOptions): void {
	const boot = readBakedPresenter(data, win.location.href);
	if (boot instanceof PresenterBootRejected) {
		throw new Error(`구운 발표자 보기 값을 읽지 못했다: ${boot.fields.map((field) => field.text).join(', ')}`);
	}
	const close = startView(root, boot, { ...viewOptions(win, o), connectFrame: connectBakedFrame });
	win.addEventListener('pagehide', (event) => {
		if (!event.persisted) close();
	});
}

/** 발표자의 타이머는 창마다 따로 돌고 발표 화면이 보낸 시각에 맞춘다. */
function viewOptions(win: Window, o: PresenterViewOptions): ViewOptions {
	return {
		connect: o.connect, createDrawing: o.createDrawing,
		memory: browserMemory(win),
		now: () => win.performance.now(),
		every: (ms, tick) => {
			const timer = win.setInterval(tick, ms);
			return () => win.clearInterval(timer);
		}
	};
}
