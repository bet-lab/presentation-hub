import type { StageEffects } from './effects.client.ts';

// 발표 화면의 커서 감추기. 키와 클리커로 넘기는 동안 화면에 두고 온 커서가 청중에게 보이지 않게, 마우스가 멈춰 있으면 감춘다.
// 발표 문서를 연 때부터 재므로, 마우스를 한 번도 움직이지 않아도 감춘다. 움직이거나 누르면 바로 다시 보인다.
// 커서가 단추·링크·영상 조작 위에 있거나 거기에 초점이 있으면 누르려는 때라 감추지 않고 다시 잰다. 이미 누르고 그대로 둔 것이면 감춘다.
// 화면이 바뀌면 브라우저가 마우스는 그대로인데 움직임을 낼 때가 있다. 화면에서의 자리가 앞과 같으면 움직이지 않은 것이다.
// 여기서는 문서 뿌리에 표시(data-cursor-hidden)만 달고, 커서를 감추는 규칙은 플레이어 문서의 스타일(player.css)에 있다.

/** 마우스가 멈춘 뒤 커서를 감추기까지(ms). 화면의 단추가 숨은(2.5초) 뒤에 감춘다 */
export const CURSOR_IDLE_MS = 3000;

const HIDDEN = 'data-cursor-hidden';
const CONTROLS = ['button', 'a[href]', 'input', 'select', 'textarea', 'summary', 'video[controls]', 'audio[controls]', '[contenteditable]', '[role="button"]', '[role="link"]', '[role="slider"]'];
const FOCUSED = CONTROLS.join(', ');
const HOVERED = CONTROLS.map((selector) => `${selector}:hover`).join(', ');

/** 멈춘 커서를 감추기 시작한다. 돌려준 함수는 커서를 돌려주고 그만둔다 */
export function hideIdleCursor(doc: Document, effects: Pick<StageEffects, 'after'>): () => void {
	const page = doc.documentElement;
	/** 마지막으로 본 마우스의 자리(화면 좌표) */
	let last: { x: number; y: number } | null = null;
	/** 누른 뒤 마우스를 아직 움직이지 않았다 */
	let used = false;
	const inUse = (): boolean => !used && (doc.querySelector(HOVERED) !== null || (doc.activeElement?.matches(FOCUSED) ?? false));
	const rest = (): void => {
		if (inUse()) cancel = effects.after(CURSOR_IDLE_MS, rest);
		else page.setAttribute(HIDDEN, '');
	};
	let cancel = effects.after(CURSOR_IDLE_MS, rest);
	const show = (): void => {
		cancel();
		page.removeAttribute(HIDDEN);
		cancel = effects.after(CURSOR_IDLE_MS, rest);
	};
	const moved = (event: PointerEvent): void => {
		if (last !== null && last.x === event.screenX && last.y === event.screenY) return;
		last = { x: event.screenX, y: event.screenY };
		used = false;
		show();
	};
	const clicked = (): void => { used = true; };
	doc.addEventListener('pointermove', moved);
	doc.addEventListener('pointerdown', show);
	doc.addEventListener('click', clicked);
	return () => {
		cancel();
		doc.removeEventListener('pointermove', moved);
		doc.removeEventListener('pointerdown', show);
		doc.removeEventListener('click', clicked);
		page.removeAttribute(HIDDEN);
	};
}
