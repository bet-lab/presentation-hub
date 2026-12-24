// 대화창, 글 입력, 사이드바와 키보드 끌기가 먼저 소비한 키는 편집기로 되돌리지 않는다.
import { copyText, pastedEdit } from './editor-clipboard.client.ts';
import type { EditorCommand } from './editor.client.ts';
import type { EditorSession } from './editor-session.client.ts';

const layer = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-slot="command"]';
// 체크박스에는 쓰는 중인 글이 없다. 켜고 끈 것을 바로 되돌릴 수 있게 편집기의 키를 받는다.
const editable = 'input:not([type="checkbox"]),textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]';

// 주소에 선택이 남는다. 이 탭에서 문서를 새로 읽을 때만 같은 조작부로 초점을 되돌린다.
const places = [
	'[data-segment-id][aria-current="true"]',
	'[data-stop][aria-pressed="true"]',
	'[data-editor-stage] [data-slot="covered-frame-cover"]',
	'[data-beat][aria-pressed="true"]'
];

function keepFocus(root: HTMLElement, signal: AbortSignal) {
	const key = 'deck-focus:' + location.pathname;
	try {
		const saved = sessionStorage.getItem(key);
		sessionStorage.removeItem(key);
		if (saved && places.includes(saved) && document.activeElement === document.body) {
			root.querySelector<HTMLElement>(saved)?.focus();
		}
		window.addEventListener('pagehide', (event) => {
			if (event.persisted || !root.contains(document.activeElement)) return;
			const place = places.find((selector) => root.querySelector(selector) === document.activeElement);
			if (place) {
				try { sessionStorage.setItem(key, place); } catch { /* 저장 공간이 없어도 선택은 주소에 있다. */ }
			}
		}, { signal });
	} catch { /* 탭 저장소에 접근할 수 없는 환경에서는 브라우저에 맡긴다. */ }
}

export function bindEditorKeys(root: HTMLElement, session: EditorSession, run: (name: EditorCommand) => void, locked = () => false) {
	const { actions } = session;
	const events = new AbortController();
	const { signal } = events;
	let composing = false;
	keepFocus(root, signal);

	function accepts(event: Event) {
		const at = event.target;
		if (locked() || event.defaultPrevented || composing || !(at instanceof Element)) return false;
		if (!root.contains(at) && at !== document.body && at !== document.documentElement) return false;
		return !at.closest(editable) && !at.closest(layer) &&
			!document.querySelector(':is(' + layer + '):not([data-state="closed"]):not([hidden])');
	}

	/** 자판의 글자가 아니라 자리로 본다. 한글 입력 중에는 같은 키가 'ㄴ'으로 온다. */
	function saves(event: KeyboardEvent) {
		const at = event.target;
		return (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.code === 'KeyS' &&
			!event.defaultPrevented && at instanceof Element && !at.closest(layer) &&
			(root.contains(at) || at === document.body || at === document.documentElement);
	}

	window.addEventListener('compositionstart', () => { composing = true; }, { signal });
	window.addEventListener('compositionend', () => { composing = false; }, { signal });
	window.addEventListener('blur', () => { composing = false; }, { signal });
	window.addEventListener('keydown', (event) => {
		if (saves(event)) {
			// 글을 쓰던 칸은 자기 처리기에서 먼저 확정한다. 여기서는 브라우저의 저장 창을 막고 바로 보낸다.
			event.preventDefault();
			if (!event.isComposing && !composing) run('save');
			return;
		}
		if (!accepts(event) || event.isComposing || event.keyCode === 229 || event.altKey) return;
		const at = event.target;
		if (event.metaKey || event.ctrlKey) {
			if (event.code === 'KeyZ') {
				event.preventDefault();
				run(event.shiftKey ? 'redo' : 'undo');
			}
		} else if (event.key === 'Escape') {
			actions.cancel();
		} else if (!event.shiftKey && !event.repeat && event.code === 'KeyB') {
			event.preventDefault();
			if (actions.current().writable) run('addBeat');
		} else if (!event.shiftKey && !event.repeat && (event.key === 'Delete' || event.key === 'Backspace') &&
			at instanceof Element && at.closest('[data-segment-id],[data-slot="covered-frame-cover"]')) {
			event.preventDefault();
			const { segment, writable } = actions.current();
			if (writable && segment) actions.commit({ kind: 'remove', id: segment.id }, undefined, true);
		}
	}, { signal });

	// 두 단축키와 브라우저 편집 메뉴가 같은 입력을 보낸다. 비동기 읽기 권한을 요구하지 않는다.
	window.addEventListener('copy', (event) => {
		if (!accepts(event) || !event.clipboardData || window.getSelection()?.toString()) return;
		const text = copyText(actions.current());
		if (!text) return;
		event.clipboardData.setData('text/plain', text);
		event.preventDefault();
	}, { signal });
	window.addEventListener('paste', (event) => {
		if (!accepts(event) || !event.clipboardData) return;
		const view = actions.current();
		if (!view.writable) return;
		const op = pastedEdit(event.clipboardData.getData('text/plain'), view, actions.freshId);
		if (op === null) return;
		event.preventDefault();
		if (typeof op === 'string') actions.notify(op);
		else actions.commit(op, { segment: op.ids[0], beat: 0 }, true);
	}, { signal });
	return () => events.abort();
}
