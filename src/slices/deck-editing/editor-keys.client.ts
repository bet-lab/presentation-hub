// 대화창, 글 입력, 사이드바와 키보드 끌기가 먼저 소비한 키는 편집기로 되돌리지 않는다.
import { copyText, pastedEdit } from './editor-clipboard.client.ts';
import type { EditorCommand } from './editor.client.ts';
import type { EditorSession } from './editor-session.client.ts';

const layer = '[role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"],[data-slot="command"]';
const editable = 'input,textarea,select,[contenteditable]:not([contenteditable="false"]),[role="textbox"]';

export function bindEditorKeys(root: HTMLElement, session: EditorSession, run: (name: EditorCommand) => void) {
	const { actions } = session;
	const events = new AbortController();
	const { signal } = events;
	let composing = false;

	function accepts(event: Event) {
		const at = event.target;
		if (event.defaultPrevented || composing || !(at instanceof Element)) return false;
		if (!root.contains(at) && at !== document.body && at !== document.documentElement) return false;
		return !at.closest(editable) && !at.closest(layer) &&
			!document.querySelector(':is(' + layer + '):not([data-state="closed"]):not([hidden])');
	}

	window.addEventListener('compositionstart', () => { composing = true; }, { signal });
	window.addEventListener('compositionend', () => { composing = false; }, { signal });
	window.addEventListener('blur', () => { composing = false; }, { signal });
	window.addEventListener('keydown', (event) => {
		if (!accepts(event) || event.isComposing || event.keyCode === 229 || event.altKey) return;
		const at = event.target;
		if (event.metaKey || event.ctrlKey) {
			if (event.code === 'KeyZ') {
				event.preventDefault();
				run(event.shiftKey ? 'redo' : 'undo');
			} else if (event.code === 'KeyS' && !event.shiftKey) {
				event.preventDefault();
				run('save');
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
