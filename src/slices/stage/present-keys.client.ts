// 발표 문서의 키. 발표 화면은 허브의 덮개 없이 혼자 선 문서라 문서의 키 사건을 바로 듣는다.
// 한 번의 누름은 한 번만 넘긴다. 물리 키(code)로 읽으므로 한글 입력 상태의 방향키도 같은 키다. 한글 입력 상태에서는 엔진에 따라
// keydown 이 조합 중 표시(isComposing, keyCode 229, key 'Process')와 함께 한 번 오거나, 그것과 보통의 keydown 이 함께 두 번 온다.
// 그래서 조합 중 표시는 보지 않고, 같은 키를 놓기(keyup) 전에 다시 온 keydown 과 눌러 둔 채 되풀이되는 keydown(repeat)은 같은
// 누름으로 보아 버린다(클리커를 누른 채로 두어도 한 칸만 간다).
// macOS 는 Cmd 를 누른 동안 놓은 다른 키의 keyup 을 보내지 않는다. 그래서 Cmd 를 놓으면 누른 키의 기록을 모두 비운다. 창이 초점을
// 잃어도 비운다(놓기를 못 받은 키가 다음 누름을 막지 않게).
// Ctrl·Meta·Alt 가 붙은 누름은 브라우저의 단축키라 건드리지 않는다. 글을 넣는 요소와 단추·링크에 초점이 있을 때의 키도 그 요소의
// 것이다(장면 안의 입력 칸과 단추). 발표 화면이 스스로 둔 단추(요청 탭의 목록에 있는 것도)에 초점이 있을 때는 스페이스와 엔터만 그 단추의 것이고, 나머지 키는
// 그대로 덱을 넘긴다(단추에 초점이 남아도 클리커가 듣는다).

export type PresentKeysOptions = {
	enterFullscreen(): void;
	/** 발표 화면이 받는 키인지(물리 키의 code) */
	handles(code: string): boolean;
	/** 받는 키를 한 번 눌렀다 */
	press(code: string): void;
};

const OWN_KEYS = 'input, textarea, select, button, a[href], [contenteditable]:not([contenteditable="false"])';

/** 발표 도구와 누락 안내, 요청 탭의 목록에 있는 단추. 제 키는 누르는 키뿐이다 */
const STAGE_CONTROLS = '.ph-controls, .ph-missing-notice, .ph-request-tab-head button, .ph-request-list button';
const PRESS_KEYS = ['Space', 'Enter', 'NumpadEnter'];

/** 그 키를 제가 쓰는 요소에서 난 사건인지 */
const fromControl = (target: EventTarget | null, code: string): boolean => {
	if (!(target instanceof Element)) return false;
	if (target.closest(STAGE_CONTROLS) !== null) return PRESS_KEYS.includes(code);
	return target.closest(OWN_KEYS) !== null;
};

/** 문서의 키를 듣기 시작한다. 돌려준 함수는 듣기를 그만둔다 */
export function listenPresentKeys(doc: Document, o: PresentKeysOptions): () => void {
	// 누르고 아직 놓지 않은 키
	const held = new Set<string>();
	// 요청이나 노트를 쓰는 칸에서 전파를 멈춰도 F5로 발표를 다시 불러오지 않는다.
	const protect = (event: KeyboardEvent): void => {
		if (event.code !== 'F5' || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
		event.preventDefault();
		if (event.repeat || held.has(event.code)) return;
		held.add(event.code);
		o.enterFullscreen();
	};
	const down = (event: KeyboardEvent): void => {
		// 요청 목록을 닫은 Esc 로 확대까지 풀지 않는다
		if (event.code === 'Escape' && (event.defaultPrevented || event.isComposing)) return;
		if (event.ctrlKey || event.metaKey || event.altKey || !o.handles(event.code) || fromControl(event.target, event.code)) return;
		// 받는 키의 기본 동작(쪽 굴리기)은 되풀이되는 누름에서도 막는다
		event.preventDefault();
		if (event.repeat || held.has(event.code)) return;
		held.add(event.code);
		o.press(event.code);
	};
	const up = (event: KeyboardEvent): void => {
		if (event.key === 'Meta') held.clear();
		else held.delete(event.code);
	};
	const blur = (): void => held.clear();
	const view = doc.defaultView;
	doc.addEventListener('keydown', protect, true);
	doc.addEventListener('keydown', down);
	doc.addEventListener('keyup', up);
	view?.addEventListener('blur', blur);
	return () => {
		doc.removeEventListener('keydown', protect, true);
		doc.removeEventListener('keydown', down);
		doc.removeEventListener('keyup', up);
		view?.removeEventListener('blur', blur);
	};
}
