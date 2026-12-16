import type { StageEffects } from './effects.client.ts';

// 전체화면. 발표 문서에서 F 키와 화면의 단추가 문서를 전체화면에 넣고 뺀다.
// 문서의 전체화면 길은 포트(Fullscreen)로 받는다. 플레이어 문서에서는 startPlayer 가 진짜 문서로 만들고, 시험은 가짜를 넘긴다.
// 넣는 것은 문서의 뿌리 요소(<html>)다. 무대만 넣으면 무대 밖에 둔 단추와 오류 화면이 빠진다. 표준 길(requestFullscreen)이 없는
// 브라우저(옛 Safari)에서는 webkit 접두사가 붙은 길을 부른다. 어느 길도 없으면(iPhone 의 Safari) 못 하는 것으로 알려, 단추를 두지
// 않게 한다. 브라우저는 사용자 동작(키, 누름) 안에서 부른 것만 받는다. 거절해도 발표는 이어진다.
// 단추는 무대 밖, 문서 뿌리 아래에 둔다. 모양은 플레이어 문서(src/apps/player/player.html)의 스타일이 허브 토큰으로 정한다.
// 평소에는 숨어 있고(data-shown 이 없다), 포인터가 움직이거나 누른 뒤 잠깐과 키보드 초점이 있을 때만 보인다. 그래서 키로만 넘기는
// 발표와, 포인터를 움직이지 않고 찍는 화면에는 나오지 않는다. 캡처·embed 문서에는 단추를 만들지 않는다.

/** 문서를 전체화면에 넣고 빼는 길 */
export type Fullscreen = {
	/** 이 브라우저가 문서를 전체화면에 넣을 수 있다 */
	supported(): boolean;
	/** 지금 전체화면이다 */
	active(): boolean;
	enter(): void;
	leave(): void;
	/** 전체화면에 들어가거나 나오면 listener 를 부른다. 돌려준 함수는 듣기를 그만둔다 */
	onChange(listener: () => void): () => void;
};

type PrefixedRequest = { webkitRequestFullscreen(): unknown };
type PrefixedExit = { webkitExitFullscreen(): unknown };
type PrefixedElement = { readonly webkitFullscreenElement: unknown };

const canRequest = (el: object): el is Pick<Element, 'requestFullscreen'> => 'requestFullscreen' in el && typeof el.requestFullscreen === 'function';
const canRequestPrefixed = (el: object): el is PrefixedRequest => 'webkitRequestFullscreen' in el && typeof el.webkitRequestFullscreen === 'function';
const canExit = (doc: object): doc is Pick<Document, 'exitFullscreen'> => 'exitFullscreen' in doc && typeof doc.exitFullscreen === 'function';
const canExitPrefixed = (doc: object): doc is PrefixedExit => 'webkitExitFullscreen' in doc && typeof doc.webkitExitFullscreen === 'function';
const hasPrefixedElement = (doc: object): doc is PrefixedElement => 'webkitFullscreenElement' in doc;

/** 부른 것이 약속을 돌려주면 그 거절을 삼킨다(사용자 동작 밖에서 불렀다, 문서가 전체화면이 아니다) */
const quietly = (call: () => unknown): void => {
	const result: unknown = call();
	if (result instanceof Promise) result.catch(() => undefined);
};

/** 문서로 만든 전체화면 길 */
export function documentFullscreen(doc: Document): Fullscreen {
	const el: object = doc.documentElement;
	const page: object = doc;
	return {
		supported: () => canRequest(el) || canRequestPrefixed(el),
		active: () => {
			if ('fullscreenElement' in page) return page.fullscreenElement !== null;
			return hasPrefixedElement(page) && page.webkitFullscreenElement !== null && page.webkitFullscreenElement !== undefined;
		},
		enter: () => {
			if (canRequest(el)) quietly(() => el.requestFullscreen());
			else if (canRequestPrefixed(el)) quietly(() => el.webkitRequestFullscreen());
		},
		leave: () => {
			if (canExit(page)) quietly(() => page.exitFullscreen());
			else if (canExitPrefixed(page)) quietly(() => page.webkitExitFullscreen());
		},
		onChange: (listener) => {
			const heard = (): void => listener();
			doc.addEventListener('fullscreenchange', heard);
			doc.addEventListener('webkitfullscreenchange', heard);
			return () => {
				doc.removeEventListener('fullscreenchange', heard);
				doc.removeEventListener('webkitfullscreenchange', heard);
			};
		}
	};
}

/** 포인터가 멈춘 뒤 단추가 숨기까지(ms) */
export const FULLSCREEN_CONTROL_IDLE_MS = 2500;

const SVG = 'http://www.w3.org/2000/svg';
/** 네 귀가 밖으로 벌어진 꼴(넣기)과 안으로 모인 꼴(빼기). 24 칸 그림판의 선 */
const ENTER_ICON = 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5';
const LEAVE_ICON = 'M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5';

export type FullscreenControl = {
	/** 전체화면이 아니면 넣고, 전체화면이면 뺀다 */
	toggle(): void;
	close(): void;
};

/** 발표 화면의 전체화면 단추를 뿌리에 두고, 넣고 빼는 일을 맡는다 */
export function createFullscreenControl(o: { root: HTMLElement; effects: StageEffects; fullscreen: Fullscreen }): FullscreenControl {
	const doc = o.root.ownerDocument;
	const button = doc.createElement('button');
	button.type = 'button';
	button.className = 'ph-fullscreen';
	button.setAttribute('aria-keyshortcuts', 'F');
	const icon = doc.createElementNS(SVG, 'svg');
	icon.setAttribute('viewBox', '0 0 24 24');
	icon.setAttribute('aria-hidden', 'true');
	const lines = doc.createElementNS(SVG, 'path');
	icon.append(lines);
	button.append(icon);

	const show = (): void => {
		const active = o.fullscreen.active();
		button.setAttribute('aria-label', active ? '전체화면 끝내기' : '전체화면');
		lines.setAttribute('d', active ? LEAVE_ICON : ENTER_ICON);
	};
	const toggle = (): void => {
		if (o.fullscreen.active()) o.fullscreen.leave();
		else o.fullscreen.enter();
	};

	/** 단추를 숨길 타이머를 거두는 함수 */
	let cancelHide: (() => void) | null = null;
	const hide = (): void => {
		cancelHide = null;
		// 포인터가 단추 위에 멈춰 있으면 그대로 두고 다시 잰다
		if (button.matches(':hover')) cancelHide = o.effects.after(FULLSCREEN_CONTROL_IDLE_MS, hide);
		else button.removeAttribute('data-shown');
	};
	const reveal = (): void => {
		cancelHide?.();
		button.setAttribute('data-shown', '');
		cancelHide = o.effects.after(FULLSCREEN_CONTROL_IDLE_MS, hide);
	};
	const clicked = (): void => {
		toggle();
		// 초점이 단추에 남으면 다음 키(방향키, 스페이스)가 단추의 것이 된다
		button.blur();
	};

	show();
	const stopChange = o.fullscreen.onChange(show);
	button.addEventListener('click', clicked);
	doc.addEventListener('pointermove', reveal);
	doc.addEventListener('pointerdown', reveal);
	o.root.append(button);
	return {
		toggle,
		close: () => {
			cancelHide?.();
			cancelHide = null;
			stopChange();
			button.removeEventListener('click', clicked);
			doc.removeEventListener('pointermove', reveal);
			doc.removeEventListener('pointerdown', reveal);
			button.remove();
		}
	};
}
