// 허브 틀이 창에서 받은 keydown 의 값을 옮긴다. 키를 누른 자리는 사건의 대상에서 읽는다.
import type { KeyEventJson } from './key-press.wire.ts';

const FIELD = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
// 대화창(시트 포함)과 명령 팔레트
const LAYER = '[role="dialog"], [role="alertdialog"], [data-slot="command"]';
const SIDEBAR = '[data-slot="sidebar"]';

const placeOf = (target: EventTarget | null, layerOpen: boolean): KeyEventJson['place'] => {
	const element = target instanceof Element ? target : null;
	if (element?.closest(FIELD)) return 'field';
	if (layerOpen || element?.closest(LAYER)) return 'layer';
	if (element?.closest(SIDEBAR)) return 'sidebar';
	return 'page';
};

/** keydown 에서 단축키 판단이 읽는 값. layerOpen 은 틀이 연 층(명령 팔레트, 단축키 표, 시트)이 있는지다 */
export const keyEventOf = (event: KeyboardEvent, layerOpen: boolean): KeyEventJson => ({
	key: event.key,
	code: event.code,
	metaKey: event.metaKey,
	ctrlKey: event.ctrlKey,
	altKey: event.altKey,
	shiftKey: event.shiftKey,
	isComposing: event.isComposing,
	place: placeOf(event.target, layerOpen)
});
