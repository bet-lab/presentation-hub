// 허브 틀의 단축키. 단축키 표와 키 처리기가 같은 목록을 읽는다(허브 화면 계획 6.4절).

export type ShortcutId = 'palette' | 'shortcuts' | 'sidebar';

export type Shortcut = { id: ShortcutId; keys: readonly string[]; label: string };

export const SHORTCUTS: readonly Shortcut[] = [
	{ id: 'palette', keys: ['⌘', 'K'], label: '명령 팔레트 열기' },
	{ id: 'shortcuts', keys: ['?'], label: '단축키 표 열기' },
	// 사이드바 부품이 스스로 듣는 키다. 표에 없는 단축키를 두지 않으려고 여기에도 적는다
	{ id: 'sidebar', keys: ['⌘', 'B'], label: '사이드바 접기' }
];

const isEditable = (target: EventTarget | null): boolean =>
	target instanceof HTMLElement &&
	(target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement);

/**
 * 누른 키가 허브 틀이 처리할 단축키인지. 글자 키는 event.code 로 읽어 한글 입력 상태에서도 같게 돈다.
 * `?` 는 자판마다 물리 키가 달라 event.key 로 읽고, 입력 칸·대화창 안과 한글 조합 중에는 듣지 않는다.
 */
export function shortcutOf(event: KeyboardEvent, layerOpen: boolean): 'palette' | 'shortcuts' | null {
	if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.code === 'KeyK') return 'palette';
	if (event.key === '?' && !event.metaKey && !event.ctrlKey && !event.altKey) {
		if (event.isComposing || layerOpen || isEditable(event.target)) return null;
		return 'shortcuts';
	}
	return null;
}
