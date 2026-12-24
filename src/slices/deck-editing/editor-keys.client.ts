// 대화창, 글 입력, 사이드바와 키보드 끌기가 먼저 소비한 키는 편집기로 되돌리지 않는다.
import { clipChosen, pastedEdit, unknownMedia, type Clipped } from './editor-clipboard.client.ts';
import type { EditorCommand, EditorView } from './editor.client.ts';
import type { EditorSession } from './editor-session.client.ts';
import { duplicateSelection, placeSegments, removeSelection } from './segment-list.client.ts';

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

/** checking은 매체를 확인하는 동안을 알리고, 돌려준 함수가 그 끝을 알린다. clipped는 클립보드에 담은 것을 알린다. */
export function bindEditorKeys(
	root: HTMLElement, session: EditorSession, run: (name: EditorCommand) => void, locked = () => false,
	checking: () => () => void = () => () => undefined, clipped: (result: Clipped) => void = () => undefined
) {
	const { actions } = session;
	const events = new AbortController();
	const { signal } = events;
	let composing = false;
	keepFocus(root, signal);

	/** 입력 칸에서 쓰는 중이거나, 대화창·메뉴·목록 상자가 열려 있거나, 편집이 잠긴 때다. */
	function occupied(at: Element) {
		return locked() || composing || !!at.closest(editable) || !!at.closest(layer) ||
			!!document.querySelector(':is(' + layer + '):not([data-state="closed"]):not([hidden])');
	}

	function accepts(event: Event) {
		const at = event.target;
		if (event.defaultPrevented || !(at instanceof Element)) return false;
		if (!root.contains(at) && at !== document.body && at !== document.documentElement) return false;
		return !occupied(at);
	}

	const lifted = () => !!document.querySelector('[data-lifted]');

	/** 초점이 있는 줄이 고른 것에 없으면 그 줄을 먼저 고른다. 검색에 가려진 구간이 대신 지워지지 않는다. */
	function focused() {
		const id = document.activeElement?.closest<HTMLElement>('[data-segment-id]')?.dataset.segmentId;
		if (id && !actions.current().chosen.includes(id)) actions.choose([id], { segment: id, beat: 0 });
		return actions.current();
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
			} else if (event.code === 'KeyD' && !event.shiftKey && !window.getSelection()?.toString()) {
				event.preventDefault();
				if (!event.repeat && !lifted()) duplicateSelection({ view: focused(), actions });
			}
		} else if (event.key === 'Escape') {
			actions.cancel();
			actions.choose([]);
		} else if (!event.shiftKey && !event.repeat && event.code === 'KeyB') {
			event.preventDefault();
			if (actions.current().writable) run('addBeat');
		} else if (!event.shiftKey && !event.repeat && (event.key === 'Delete' || event.key === 'Backspace') &&
			at instanceof Element && at.closest('[data-segment-id],[data-slot="covered-frame-cover"]')) {
			event.preventDefault();
			if (!lifted()) removeSelection({ view: focused(), actions });
		}
	}, { signal });

	// 두 단축키와 브라우저 편집 메뉴가 같은 입력을 보낸다. 비동기 읽기 권한을 요구하지 않는다.
	const take = (event: ClipboardEvent) => {
		const cut = event.type === 'cut';
		if (!accepts(event) || !event.clipboardData || window.getSelection()?.toString() || (cut && !actions.current().writable)) return;
		if (cut && lifted()) {
			event.preventDefault();
			return;
		}
		const view = focused();
		const taken = clipChosen(view, cut);
		if (!taken) return;
		event.preventDefault();
		if (typeof taken === 'string') {
			actions.notify(taken);
			return;
		}
		event.clipboardData.setData('text/plain', taken.text);
		if (cut && event.clipboardData.getData('text/plain') !== taken.text) {
			actions.notify('클립보드에 담지 못해 구간을 지우지 않았습니다.');
			return;
		}
		if (!cut || removeSelection({ view, actions })) clipped(taken);
	};
	window.addEventListener('copy', take, { signal });
	window.addEventListener('cut', take, { signal });
	// 매체를 확인하느라 밀린 붙여넣기는 누른 차례대로 넣는다.
	let queue = Promise.resolve();
	let waiting = 0;
	// 어느 구간 뒤에 넣으라던 것이 이제 어느 구간 뒤인지 잇따라 적는다.
	const placed = new Map<string | null, string>();
	// 밀린 것을 넣으며 그 구간을 고른 때의 화면이다.
	let arrived: EditorView | null = null;
	/** 그때 고른 것과 편집하던 것이 지금도 그대로다. 함께 고른 구간만 바꾸면 판은 오르지 않는다. */
	const untouched = (then: EditorView, now: EditorView) => then.revision === now.revision && then.chosen.join() === now.chosen.join();
	let refused = '';

	/**
	 * 누를 때 고른 것의 마지막 구간 뒤에 넣는다. 같은 자리를 누른 앞의 것이 있으면 그 뒤이고, 그 구간이 사라졌으면 지금 고른 구간 뒤다.
	 * 기다리는 사이 다른 일을 시작했거나 다른 것을 고르거나 고치거나 집었으면 넣기만 하고 고른 구간과 초점은 둔다.
	 */
	function insert(text: string, pressed: EditorView) {
		const view = actions.current();
		const after = pressed.chosen.at(-1) ?? null;
		if (!view.writable) {
			refused = '저장이 잠겨 붙여넣지 않았습니다. 다시 붙여넣으세요.';
			return;
		}
		let end = after;
		for (let next = placed.get(end); next !== undefined; next = placed.get(end)) end = next;
		const op = pastedEdit(text, view, actions.freshId, view.deck.segments.find((row) => row.id === end)?.id);
		if (!op || typeof op === 'string') {
			refused = op ?? '';
			return;
		}
		const waited = untouched(pressed, view) || (!!arrived && untouched(arrived, view));
		if (!waited || lifted() || occupied(document.activeElement ?? document.body)) {
			if (!actions.commit(op)) return;
		} else {
			if (!placeSegments(actions, op)) return;
			arrived = actions.current();
		}
		const last = op.ids.at(-1) ?? '';
		placed.set(after, last).set(end, last);
	}

	function later(text: string, hashes: readonly string[], pressed: EditorView) {
		waiting++;
		queue = queue.then(async () => {
			if (hashes.length) {
				const done = checking();
				const problem = await session.mediaProblem(hashes, signal);
				done();
				if (problem) {
					refused = problem;
					return;
				}
			}
			if (!signal.aborted) insert(text, pressed);
		}).finally(() => {
			if (--waiting) return;
			// 뒤에 넣은 구간이 안내를 지우므로 밀린 것을 다 넣은 뒤에 알린다.
			if (refused && !signal.aborted) actions.notify(refused);
			placed.clear();
			refused = '';
		});
	}

	window.addEventListener('paste', (event) => {
		if (!accepts(event) || !event.clipboardData) return;
		const view = actions.current();
		if (!view.writable) return;
		const text = event.clipboardData.getData('text/plain');
		const op = pastedEdit(text, view, actions.freshId);
		if (op === null) return;
		event.preventDefault();
		if (typeof op === 'string') {
			actions.notify(op);
			return;
		}
		const hashes = unknownMedia(text, op.clip.segments, view, session.chosen);
		if (hashes.length || waiting) later(text, hashes, view);
		else placeSegments(actions, op);
	}, { signal });
	return () => events.abort();
}
