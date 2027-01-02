// 발표자 보기의 키. 발표 화면과 같은 키로 넘긴다: 다음은 오른쪽·아래 방향키, PageDown, 스페이스, 이전은 왼쪽·위 방향키, PageUp 이다.
// Home 과 End 는 처음과 마지막 자리로 간다. 물리 키(code)로 읽으므로 한글 입력 상태에서도 같은 키다.
// 눌러 둔 채 되풀이되는 누름(repeat)과 놓기 전에 다시 온 누름은 버린다(클리커를 누른 채로 두어도 한 칸만 간다). Cmd 를 놓거나 창이
// 초점을 잃으면 누른 키의 기록을 비운다(macOS 는 Cmd 를 누른 동안 놓은 키의 keyup 을 보내지 않는다).
// Ctrl·Meta·Alt 가 붙은 누름은 브라우저의 단축키라 건드리지 않는다. 단추에 초점이 있을 때 스페이스와 엔터는 그 단추의 것이다.
// 방향키는 단추에 초점이 있어도 덱을 넘긴다(자리 띠의 단추를 누른 뒤에도 방향키로 이어 넘긴다).
// O 는 전체 보기를 열고 닫는다. 열려 있는 동안 방향키와 Home·End 는 칸의 초점만 옮기고 덱은 넘기지 않으며, Escape 는 닫는다. PageDown 과
// PageUp 은 그때도 덱을 넘긴다(발표용 리모컨이 이 키를 쓴다). 방향키를 누르고 있으면 칸을 이어서 지난다.
// 숫자를 누르고 Enter 를 누르면 그 번호의 슬라이드로 간다. 숫자를 누른 뒤의 Enter 는 단추에 초점이 있어도 번호의 것이다.
// B 와 . 은 청중 화면을 검게, W 는 희게 가린다. 발표 화면과 같은 키다.
// Z 는 확대할 곳을 고르게 하고, 고르거나 확대하는 중이면 원래 크기로 되돌린다. Escape 도 되돌린다.
// Shift 를 누른 아래·위 방향키는 노트를 내려 읽고 올린다. 누르고 있으면 이어서 움직인다. + 와 - 는 노트의 글자를 키우고 줄인다.

/** 전체 보기에서 초점을 옮길 곳. here 는 옮기지 않고 초점을 칸으로 되돌린다 */
export type TileStep = 'left' | 'right' | 'up' | 'down' | 'first' | 'last' | 'here';
export type OverviewKeys = { isOpen(): boolean; toggle(): void; close(): void; move(step: TileStep): void };
export type ViewKeys = {
	next(): void;
	prev(): void;
	first(): void;
	last(): void;
	/** 청중 화면을 검게, 희게 가린다 */
	black(): void;
	white(): void;
	loopKey?(code: string): (() => void) | null;
	/** 슬라이드의 일부 확대(zoom.client.ts) */
	drawing?: { key(code: string): (() => void) | null } | undefined;
	zoom: { toggle(): void; active(): boolean };
	/** 노트를 내려 읽고(1) 올린다(-1), 글자를 키우고(1) 줄인다(-1) */
	notes: { scroll(way: 1 | -1): void; resize(way: 1 | -1): void };
	/** 번호로 가기(slide-number.client.ts) */
	number: { handles(code: string): boolean; press(code: string): void; clear(): void };
	overview: OverviewKeys;
	shortcuts?: { toggle(): void };
	marks?: { add(): void; write(): void } | null;
};

const NEXT = new Set(['ArrowRight', 'ArrowDown', 'PageDown', 'Space']);
const PREV = new Set(['ArrowLeft', 'ArrowUp', 'PageUp']);
const LARGER = new Set(['Equal', 'NumpadAdd']);
const SMALLER = new Set(['Minus', 'NumpadSubtract']);
const CONTROL_KEYS = new Set(['Space', 'Enter', 'NumpadEnter']);
const TILE_STEPS = new Map<string, TileStep>([
	['ArrowLeft', 'left'], ['ArrowRight', 'right'], ['ArrowUp', 'up'], ['ArrowDown', 'down'],
	['Home', 'first'], ['End', 'last'], ['Space', 'here'], ['Enter', 'here'], ['NumpadEnter', 'here']
]);
/** 목표 시간 칸에서 그 칸의 것인 키. 나머지는 칸을 떠나 제 일을 한다. 분을 적은 채로 리모컨을 눌러도 덱이 넘어가야 한다 */
const FIELD_KEYS = /^(?:Digit\d|Numpad\d|Backspace|Delete|Tab)$/;
const LEAVE_KEYS = new Set(['Enter', 'NumpadEnter', 'Escape']);
const OWN_KEYS = 'input, textarea, select, button, a[href], [contenteditable]:not([contenteditable="false"])';

const fromControl = (target: EventTarget | null): boolean => target instanceof Element && target.closest(OWN_KEYS) !== null;

const movement = (code: string, o: ViewKeys): (() => void) | null => {
	if (NEXT.has(code)) return o.next;
	if (PREV.has(code)) return o.prev;
	if (code === 'Home') return o.first;
	if (code === 'End') return o.last;
	return null;
};

const actionOf = (code: string, o: ViewKeys): (() => void) | null => {
	const loop = o.loopKey?.(code);
	if (loop) return loop;
	if (code === 'KeyM' && o.marks) return o.marks.add;
	if (code === 'KeyR' && o.marks) return o.marks.write;
	if (code === 'KeyO') return o.overview.toggle;
	if (code === 'KeyB' || code === 'Period') return o.black;
	if (code === 'KeyW') return o.white;
	if (LARGER.has(code)) return () => o.notes.resize(1);
	if (SMALLER.has(code)) return () => o.notes.resize(-1);
	if (o.overview.isOpen()) {
		if (code === 'Escape') return o.overview.close;
		const step = TILE_STEPS.get(code);
		if (step !== undefined) return () => o.overview.move(step);
	}
	if (!o.overview.isOpen() && (code === 'KeyZ' || (code === 'Escape' && o.zoom.active()))) return o.zoom.toggle;
	const drawing = !o.overview.isOpen() && o.drawing?.key(code);
	if (drawing) return drawing;
	return movement(code, o);
};

/** 문서의 키를 듣기 시작한다. 돌려준 함수는 듣기를 그만둔다 */
export function listenViewKeys(doc: Document, o: ViewKeys): () => void {
	const held = new Set<string>();
	// 요청이나 노트를 쓰는 칸에서 전파를 멈춰도 F5로 발표를 다시 불러오지 않는다.
	const protect = (event: KeyboardEvent): void => {
		if (event.code !== 'F5' || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
		event.preventDefault();
	};
	const down = (event: KeyboardEvent): void => {
		// 노트 입력은 조합, 문장 이동, 개행을 포함한 모든 키를 직접 받는다.
		if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.target instanceof HTMLTextAreaElement) return;
		if (event.target instanceof Element && event.target.closest('dialog:not(.ph-key-panel), [contenteditable]:not([contenteditable="false"])')) return;
		if ((event.code === 'KeyM' || event.code === 'KeyR') &&
			(event.shiftKey || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement)) return;
		if (event.ctrlKey || event.metaKey || event.altKey) return;
		const field = event.target instanceof HTMLInputElement ? event.target : null;
		const picker = event.target instanceof HTMLSelectElement ? event.target : null;
		if ((event.key === '?' || (event.code === 'Slash' && event.shiftKey)) && !field && !picker && o.shortcuts) {
			event.preventDefault();
			if (!event.repeat) o.shortcuts.toggle();
			return;
		}
		const notes = event.shiftKey && (event.code === 'ArrowDown' || event.code === 'ArrowUp');
		// 닫기와 초점 이동은 단축키 창이 맡고, 클리커와 장면 이동 키, 노트를 움직이는 키는 그대로 받는다.
		if (event.target instanceof Element && event.target.closest('.ph-key-panel')) {
			if (notes) {
				event.preventDefault();
				o.notes.scroll(event.code === 'ArrowDown' ? 1 : -1);
				return;
			}
			const move = movement(event.code, o);
			if (!move) return;
			event.preventDefault();
			if (event.repeat || held.has(event.code)) return;
			held.add(event.code);
			move();
			return;
		}
		if (field !== null && FIELD_KEYS.test(event.code)) return;
		if (field !== null && LEAVE_KEYS.has(event.code)) {
			event.preventDefault();
			field.blur();
			return;
		}
		if (field === null && o.number.handles(event.code)) {
			event.preventDefault();
			if (event.repeat || held.has(event.code)) return;
			held.add(event.code);
			picker?.blur();
			o.number.press(event.code);
			return;
		}
		if (field === null && CONTROL_KEYS.has(event.code) && fromControl(event.target)) {
			// 엔터를 누르고 있으면 브라우저가 단추를 되풀이해 누른다. 전체 보기를 연 엔터가 칸까지 고르지 않게 막는다
			if (event.repeat && event.code !== 'Space') event.preventDefault();
			return;
		}
		if (notes && !o.overview.isOpen()) {
			event.preventDefault();
			o.notes.scroll(event.code === 'ArrowDown' ? 1 : -1);
			return;
		}
		const action = actionOf(event.code, o);
		if (action === null) return;
		(field ?? picker)?.blur();
		// 받는 키의 기본 동작(쪽 굴리기)은 되풀이되는 누름에서도 막는다
		event.preventDefault();
		const browsing = o.overview.isOpen() && event.code.startsWith('Arrow');
		if (!browsing && (event.repeat || held.has(event.code))) return;
		held.add(event.code);
		o.number.clear();
		action();
	};
	const up = (event: KeyboardEvent): void => {
		if (event.key === 'Meta') held.clear();
		else held.delete(event.code);
	};
	const blur = (): void => held.clear();
	const focus = (event: FocusEvent): void => {
		if (event.target instanceof HTMLTextAreaElement) o.number.clear();
	};
	const view = doc.defaultView;
	doc.addEventListener('focusin', focus);
	doc.addEventListener('keydown', protect, true);
	doc.addEventListener('keydown', down);
	doc.addEventListener('keyup', up);
	view?.addEventListener('blur', blur);
	return () => {
		doc.removeEventListener('focusin', focus);
		doc.removeEventListener('keydown', protect, true);
		doc.removeEventListener('keydown', down);
		doc.removeEventListener('keyup', up);
		view?.removeEventListener('blur', blur);
	};
}
