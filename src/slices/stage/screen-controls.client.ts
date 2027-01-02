import { createControlButton } from './control-button.client.ts';
import type { StageEffects } from './effects.client.ts';
import { createFullscreenControl, FULLSCREEN_CONTROL_IDLE_MS, type Fullscreen } from './fullscreen.client.ts';
import type { OpenPresenter } from './ports.ts';
import { createPresenterButton } from './presenter-button.client.ts';
import { createRequestButton } from './request-button.client.ts';
import type { RequestDesk } from './request-desk.client.ts';
import { createReferenceButton } from './slide-reference.client.ts';
import type { ZoomLook } from './screen-zoom.client.ts';
import { createZoomButtons } from './zoom-button.client.ts';

// 발표 화면의 단추 묶음: 레이저, 펜, 확대, 에이전트용 주소 복사, 요청 남기기, 발표자 보기, 전체화면. 무대 밖, 문서 뿌리 아래 오른쪽 아래에 둔다. 모양은 플레이어
// 문서의 스타일(src/apps/player/player.css)이 정한다.
// 평소에는 숨어 있고(data-shown 이 없다), 마우스가 움직이거나 누른 뒤 잠깐과 키보드 초점이 있을 때만 보인다. 손가락은 화면
// 가운데를 눌렀을 때만 보인다(present-touch.client.ts 가 tapped 를 부른다). 가장자리를 눌러 넘길 때마다 단추가 뜨지 않게 한다. 그래서 키로만 넘기는
// 발표와, 포인터를 움직이지 않고 찍는 화면에는 나오지 않는다. 캡처·embed 문서에는 만들지 않는다.
// 마우스를 단추 위에 둔 채로도 없앨 수 있다. 덱을 넘기면 숨고, H 키로 숨기면 마우스를 움직여도 다시 누를 때까지 나오지 않는다. H 는
// 키보드 초점도 거둔다. 덱을 넘길 때는 초점을 빼앗지 않아, 초점이 있는 단추는 남는다.
// 브라우저는 사용자 동작 안에서 연 창만 받는다. P 키로 연 발표자 보기를 막으면 까닭을 적고 발표자 보기 단추에 초점을 주고 숨기지 않아,
// 누르는 동작으로 다시 열게 한다. 열리거나 덱을 넘기면 다시 숨는다(청중 화면에 단추가 남지 않게).
// 요청을 적는 칸과 남긴 요청의 상태(request-desk.client.ts)는 단추가 숨어도 남는다. H 로 숨기면 함께 숨고, 쓰던 글은 남는다.

const BLOCKED = '브라우저가 새 창을 막았습니다. 누르면 다시 엽니다';

export type ScreenControls = {
	/** 전체화면에 넣고 뺀다. 브라우저가 못 하면 null 이다 */
	readonly toggleFullscreen: (() => void) | null;
	/** 발표자 보기를 연다 */
	openPresenter(): void;
	/** 단추를 숨겨 두거나, 숨겨 둔 것을 다시 보인다 */
	toggleHidden(): void;
	/** 손가락으로 화면 가운데를 눌렀다. 단추를 보이고, 보이고 있었으면 숨긴다 */
	tapped(): void;
	/** 덱이 움직였다. 단추를 숨기고, 막힌 창을 다시 열라고 세워 둔 단추도 물린다 */
	moved(): void;
	/** 확대가 바뀌었다. here 면 이 화면에서 한 일이라 단추를 보인다. 발표자 보기에서 바꾼 것이면 청중 화면에 단추를 띄우지 않는다 */
	zoomed(here: boolean): void;
	loopChanged(paused: boolean | null): void;
	close(): void;
};

export function createScreenControls(o: {
	root: HTMLElement;
	effects: StageEffects;
	fullscreen: Fullscreen;
	openPresenter: OpenPresenter;
	/** 지금 슬라이드의 에이전트용 주소를 복사하고 화면에 보일 결과를 돌려준다. 주소가 없는 문서(구운 파일)면 null 이고 단추를 두지 않는다 */
	copyReference: (() => Promise<string>) | null;
	/** 요청을 적는 칸. 요청을 받을 곳이 없는 문서(구운 파일)면 null 이고 단추를 두지 않는다. 거두는 일은 만든 쪽이 한다 */
	desk: Pick<RequestDesk, 'element' | 'toggle' | 'conceal'> | null;
	drawing?: HTMLElement;
	loop?: { toggle(): void; end(): void } | undefined;
	/** 확대를 켜고 끄는 일과 단추가 그릴 모습 */
	zoom: { toggle(): void; look(): ZoomLook & { readonly covered: boolean } };
}): ScreenControls {
	const doc = o.root.ownerDocument;
	const group = doc.createElement('div');
	group.className = 'ph-controls';
	// 영어 덱을 실은 문서에서도 허브의 글은 한국어다.
	group.lang = 'ko';
	/** 단추를 누른 결과를 잠깐 적는 줄. 단추와 함께 사라진다 */
	const note = doc.createElement('span');
	note.className = 'ph-control-note';
	note.setAttribute('role', 'status');
	/** 막힌 발표자 보기를 다시 열게 단추를 세워 두었다 */
	let asking = false;
	/** H 키로 숨겨 두었다. 마우스를 움직여도 보이지 않는다 */
	let off = false;
	/** 단추를 누른 뒤 마우스를 아직 움직이지 않았다. 전체화면에 넣고 그 자리에 둔 마우스 때문에 단추가 청중 화면에 남지 않게 한다 */
	let used = false;
	/** 마지막 복사의 번호. 단추를 물리거나 다시 복사하면 올라, 그 전에 시작한 복사의 늦은 결과를 버린다. 저절로 숨은 것은 세지 않는다 */
	let turn = 0;
	/** 마지막으로 본 마우스의 자리(화면 좌표). 화면이 바뀌면 브라우저가 마우스는 그대로인데 움직임을 낸다 */
	let last: { x: number; y: number } | null = null;
	/** 단추를 숨길 타이머를 거두는 함수 */
	let cancelHide: (() => void) | null = null;

	const buttons = (): HTMLButtonElement[] => [...group.querySelectorAll('button')];
	const hide = (): void => {
		cancelHide?.();
		cancelHide = null;
		note.textContent = '';
		for (const button of buttons()) button.removeAttribute('data-shown');
	};
	const rest = (): void => {
		cancelHide = null;
		// 결과를 보인 뒤에는 막힌 창의 안내로 돌아온다. 같은 글을 다시 넣으면 화면 낭독기가 되풀이해 읽는다
		const settled = asking ? BLOCKED : '';
		if (note.textContent !== settled) note.textContent = settled;
		// 포인터가 누르려고 단추 위에 멈춰 있거나 다시 열기를 기다리면 그대로 두고 다시 잰다
		if (asking || !used && buttons().some((button) => button.matches(':hover'))) cancelHide = o.effects.after(FULLSCREEN_CONTROL_IDLE_MS, rest);
		else hide();
	};
	const reveal = (): void => {
		cancelHide?.();
		for (const button of buttons()) button.toggleAttribute('data-shown', !button.hidden);
		cancelHide = o.effects.after(FULLSCREEN_CONTROL_IDLE_MS, rest);
	};
	const say = (text: string): void => {
		note.textContent = text;
		reveal();
	};
	/** 다시 열기를 기다리던 것도 그만두고 숨긴다 */
	const dismiss = (): void => {
		turn += 1;
		if (asking) presenter.element.blur();
		asking = false;
		hide();
	};

	const pointed = (event: PointerEvent): void => {
		if (event.pointerType === 'touch') return;
		if (event.type === 'pointermove') {
			if (last !== null && last.x === event.screenX && last.y === event.screenY) return;
			last = { x: event.screenX, y: event.screenY };
			used = false;
		}
		if (!off || asking) reveal();
	};
	const clicked = (): void => { used = true; };

	const openPresenter = (): void => {
		const wasAsking = asking;
		asking = o.openPresenter() === 'blocked';
		if (asking) {
			say(BLOCKED);
			presenter.element.focus({ preventScroll: true });
		} else if (wasAsking) {
			note.textContent = '';
		}
	};
	const { copyReference } = o;
	const copy = async (ask: () => Promise<string>): Promise<void> => {
		turn += 1;
		const mine = turn;
		const result = await ask();
		if (turn === mine) say(result);
	};
	const reference = copyReference === null ? null : createReferenceButton(doc, () => void copy(copyReference));
	const { desk } = o;
	const zoom = createZoomButtons(doc, o.zoom.toggle);
	zoom.draw(o.zoom.look());
	const request = desk === null ? null : createRequestButton(doc, desk.toggle);
	const presenter = createPresenterButton(doc, openPresenter);
	const screen = o.fullscreen.supported() ? createFullscreenControl(doc, o.fullscreen) : null;
	const pause = o.loop && createControlButton(doc, { className: 'ph-loop-toggle', key: 'K', press: o.loop.toggle });
	const end = o.loop && createControlButton(doc, { className: 'ph-loop-end', key: 'X', press: o.loop.end });
	const loopChanged = (paused: boolean | null): void => {
		if (!pause || !end) return;
		if (paused === null) {
			pause.element.remove();
			end.element.remove();
			return;
		}
		pause.element.toggleAttribute('data-resume', paused);
		pause.show(paused ? '자동 반복 이어 하기' : '자동 반복 일시정지');
	};
	group.append(note);
	if (o.drawing) group.append(o.drawing);
	group.append(...zoom.elements);
	if (pause && end) {
		loopChanged(false);
		end.show('자동 반복 끝내기');
		group.append(pause.element, end.element);
	}
	if (reference !== null) group.append(reference.element);
	if (request !== null) group.append(request.element);
	group.append(presenter.element);
	if (screen !== null) group.append(screen.element);
	group.addEventListener('click', clicked);
	doc.addEventListener('pointermove', pointed);
	doc.addEventListener('pointerdown', pointed);
	o.root.append(group);
	// 단추 뒤에 둔다. 칸의 자리를 단추가 띄운 글에 맞추는 스타일이 이 차례를 본다
	if (desk !== null) o.root.append(desk.element);
	return {
		toggleFullscreen: screen === null ? null : screen.toggle,
		openPresenter,
		toggleHidden: () => {
			off = !off;
			group.toggleAttribute('data-concealed', off);
			if (off) {
				// 초점이 남으면 :focus-visible 이 단추를 계속 보인다
				for (const button of buttons()) button.blur();
				desk?.conceal(true);
				dismiss();
			} else {
				desk?.conceal(false);
				reveal();
			}
		},
		tapped: () => {
			off = false;
			group.removeAttribute('data-concealed');
			desk?.conceal(false);
			if (!asking && buttons().some((button) => button.hasAttribute('data-shown'))) dismiss();
			else reveal();
		},
		moved: dismiss,
		loopChanged,
		zoomed: (here) => {
			const shown = buttons().some((button) => button.hasAttribute('data-shown'));
			zoom.draw(o.zoom.look());
			if (shown || (here && !off)) reveal();
		},
		close: () => {
			turn += 1;
			cancelHide?.();
			cancelHide = null;
			doc.removeEventListener('pointermove', pointed);
			doc.removeEventListener('pointerdown', pointed);
			pause?.close();
			end?.close();
			zoom.close();
			reference?.close();
			request?.close();
			presenter.close();
			screen?.close();
			group.remove();
		}
	};
}
