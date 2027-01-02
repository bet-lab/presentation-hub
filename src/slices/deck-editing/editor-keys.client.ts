// 대화창, 글 입력, 사이드바와 키보드 끌기가 먼저 소비한 키는 편집기로 되돌리지 않는다.
import type { GroupAction } from './box-groups.client.ts';
import { broughtLanguage, clipChosen, otherRatio, pastedEdit, unknownMedia, type AskedMedia, type Clipped } from './editor-clipboard.client.ts';
import type { EditorCommand, EditorView } from './editor.client.ts';
import type { EditorSession } from './editor-session.client.ts';
import type { DeckJson } from './format.wire.ts';
import { asSegments, clipBoxes, duplicateBoxes, pasteBoxes, readBoxes, removeBoxes, type BoxClip } from './free-layout-boxes.client.ts';
import { pastedFiles } from './picture-insert.client.ts';
import type { DeckLanguage } from './ports.ts';
import { removeSlides } from './removal.svelte.ts';
import { cutTooEarly, duplicateSelection, layered, lifted, placeSegments, removeSelection, untouched, writing } from './segment-list.client.ts';
import { mergeSelection } from './segment-merge.svelte.ts';
import { stepSegment } from './segment-moves.client.ts';
import { usedId } from './takes.client.ts';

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

/** 스페이스로 재생하는 자리. 단추와 목록의 줄, 멈춤점 손잡이에서는 스페이스가 다른 일을 한다. */
const PLAYS = '[data-slot="covered-frame-cover"],[data-scrub] [role="slider"]';

/** 그 자리를 품은 줄의 구간. 줄 안의 멈춤점 그림과 단추도 그 줄이다. */
const rowAt = (at: Element | null) =>
	at?.closest('[data-segment-index]')?.querySelector<HTMLElement>('[data-segment-id]')?.dataset.segmentId;

/** 무대가 맡는 일 */
export type StageKeys = {
	/** 붙여넣은 그림 파일을 받는다 */
	pictures?(files: File[]): void;
	/** 무대나 속성의 목록에서 고른 자유 배치의 상자. 지금 자리에 보이지 않아도 고른 것이다. 없으면 빈 목록이다 */
	boxes?(): number[];
	/** 지금 상자를 고칠 수 없으면 무엇을 한 뒤에 할 수 있는지(`버전 미리보기를 끝낸 뒤`) */
	busy?(): string;
	/** 상자 도구가 내려가 있는 자유 배치인지. 이때 무대에서 누른 키는 고른 상자가 없어도 구간의 것이 아니다 */
	parked?(): boolean;
	/** 새로 놓은 상자를 고른다. 빈 목록이면 고른 것을 푼다 */
	chooseBoxes?(indexes: number[]): void;
	groupBoxes?(how: GroupAction): void;
};

/**
 * 편집기를 덮은 전체 보기. 초점이 머리줄에 있어도 고른 것을 고치는 단축키는 여기에 먼저 묻는다.
 * clears는 고칠 구간이 모두 보이면 참이고, 아니면 까닭(left는 「삭제하지」 꼴)을 알리고 거짓을 준다
 */
export type Overview = { clears(view: EditorView, left: string): boolean };

/** checking은 매체를 확인하는 동안을 알리고, 돌려준 함수가 그 끝을 알린다. clipped는 클립보드에 담은 것을 알린다.
 * reshaped는 비율이 다른 덱에서 와 모양 그대로 놓은 구간과 그 비율을, brought는 붙인 구간이 있던 다른 덱의 언어를 알린다. leave는 보던 지난 판에서 지금 판으로 돌아간다. */
export function bindEditorKeys(
	root: HTMLElement, session: EditorSession, run: (name: EditorCommand) => void, locked = () => false,
	checking: () => () => void = () => () => undefined, clipped: (result: Clipped) => void = () => undefined,
	reshaped: (ids: string[], canvas: DeckJson['canvas']) => void = () => undefined,
	leave: () => void = () => { session.peek(null); },
	browse?: (step: -1 | 0 | 1) => void,
	stage: StageKeys = {},
	overview: () => Overview | null = () => null,
	brought: (language: DeckLanguage) => void = () => undefined
) {
	const { actions } = session;
	const events = new AbortController();
	const { signal } = events;
	let composing = false;
	keepFocus(root, signal);

	function pasted(deck: DeckJson, op: Exclude<ReturnType<typeof pastedEdit>, string | null>, text: string) {
		const ids = otherRatio(deck, op);
		if (op.clip.canvas && ids.length) reshaped(ids, op.clip.canvas);
		const language = broughtLanguage(text, { deck, workspace: actions.current().workspace });
		if (language) brought(language);
	}

	/** 글을 조합하는 중이거나 편집이 잠긴 때다. */
	const held = () => locked() || composing;

	/** WebKit은 마우스로 누른 단추 대신 그 단추를 감싼 요소에 초점을 둔다. 그 요소가 편집기를 감싸도 편집기의 키다. */
	const ours = (at: Element) => root.contains(at) || at.contains(root);

	function accepts(event: Event) {
		const at = event.target;
		return !event.defaultPrevented && at instanceof Element && ours(at) && !held() && !writing(at);
	}

	/** 초점이 있는 줄이 고른 것에 없으면 그 줄을 먼저 고른다. 검색에 가려진 구간이 대신 지워지지 않는다. */
	function focused() {
		const id = rowAt(document.activeElement);
		if (id && !actions.current().chosen.includes(id)) actions.choose([id], { segment: id, beat: 0 });
		return actions.current();
	}

	/**
	 * 시간축, 자유 배치 도구, 속성의 목록에 초점이 있거나 무대에서 상자나 요소를 고른 채다. 이때의 ⌘X, ⌘D, ⌫는 구간을 보고 누른 것이 아니므로 받아서 버린다.
	 * 재생하는 동안에는 무대가 고른 것의 표시를 걷으므로 표시로 가리지 못한다. 고른 것이 없어도 버린다.
	 * 고른 상자가 지금 자리에 보이지 않아도 마찬가지다. 속성의 목록에서는 복제를 되돌리면 고른 상자가 없어지기도 한다. 초점이 목록의 줄에 있으면 구간의 일이다.
	 */
	function elsewhere() {
		const at = document.activeElement;
		return !rowAt(at) && (session.running() || boxes().length > 0 || !!stage.parked?.() || !!at?.closest('[data-scrub],[data-slot="free-layout-tools"]') || listed(at) || !!root.querySelector('[data-picked]'));
	}

	/** 속성에서 항목이 여럿인 필드의 조작부 */
	const listed = (at: Element | null) => !!at?.closest('[data-field-group="list"]');

	/** 초점이 목록의 줄에 없으면 고른 상자의 일이다. 구간이 아니라 상자를 복제하고 담는다. */
	const boxes = () => rowAt(document.activeElement) ? [] : stage.boxes?.() ?? [];

	/** 재생하거나 버전을 미리 보는 동안에는 고른 상자를 고치지 않는다. 그 키를 구간의 것으로 읽지도 않는다. */
	const busy = () => session.running() ? '재생을 멈춘 뒤' : stage.busy?.() ?? '';

	/** 지금 상자를 고칠 수 없으면 까닭을 알리고 참을 준다. 보이지 않는 선택을 고치지 않는다 */
	function refuses(ask: string) {
		const why = busy();
		if (!why || rowAt(document.activeElement) || !(boxes().length || stage.parked?.())) return false;
		actions.notify(`${why} 상자를 ${ask}.`);
		return true;
	}

	/** 놓은 상자를 고르거나 하지 못한 까닭을 알린다. */
	function settle(done: number[] | string) {
		if (typeof done === 'string') actions.notify(done);
		else stage.chooseBoxes?.(done);
	}

	/** 고칠 것이 화면에 보이는지. 전체 보기가 열렸을 때만 가린다 */
	const clears = (view: EditorView, left: string) => overview()?.clears(view, left) ?? true;

	/** 앞뒤 구간으로 가는 키를 받는 자리는 무대와 위의 단추 줄이다. 굴릴 것이 없는 화면에서는 어디에도 초점이 없을 때도 받는다. */
	const turns = (at: Element) => !overview() && !!actions.current().segment && !at.closest('[role="slider"],[data-beat]') && (!!at.closest('[data-editor-stage],[data-editor-bar]') ||
		(at.contains(root) && document.documentElement.scrollHeight <= innerHeight));

	/** 자판의 글자가 아니라 자리로 본다. 한글 입력 중에는 같은 키가 'ㄴ'으로 온다. */
	function saves(event: KeyboardEvent) {
		const at = event.target;
		return (event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.code === 'KeyS' &&
			!event.defaultPrevented && at instanceof Element && !layered(at) && ours(at);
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
			} else if (event.code === 'KeyD' && !event.shiftKey && (boxes().length || !window.getSelection()?.toString())) {
				event.preventDefault();
				if (event.repeat || !actions.current().writable || lifted() || refuses('복제하세요')) return;
				const picked = boxes();
				if (picked.length) {
					settle(duplicateBoxes({ view: actions.current(), actions }, picked));
				} else if (!elsewhere()) {
					const view = focused();
					if (clears(view, '복제하지')) duplicateSelection({ view, actions });
				}
			} else if (event.code === 'KeyG' && boxes().length > 1) {
				event.preventDefault();
				if (event.repeat || !actions.current().writable || lifted() || refuses(event.shiftKey ? '풀어 주세요' : '묶어 주세요')) return;
				stage.groupBoxes?.(event.shiftKey ? 'ungroup' : 'group');
			} else if (event.code === 'KeyG' && !event.shiftKey && actions.current().chosen.length > 1) {
				// 한 장만 골랐으면 브라우저의 다음 찾기로 둔다
				event.preventDefault();
				const view = actions.current();
				if (!event.repeat && view.writable && !lifted() && !elsewhere() && clears(view, '합치지')) mergeSelection({ view, actions });
			} else if (event.code === 'KeyX' && event.repeat) {
				// 누르고 있는 동안 다음 구간까지 잇따라 잘리지 않게 한다. 키를 막으면 cut이 오지 않는다.
				event.preventDefault();
			}
		} else if (event.key === 'Escape') {
			if (session.pause()) return;
			browse?.(0);
			if (actions.current().peek) {
				leave();
				return;
			}
			actions.cancel();
			actions.choose([]);
		} else if (!event.shiftKey && !event.repeat && at instanceof Element && (event.code === 'KeyP' || (event.key === ' ' && at.matches(PLAYS)))) {
			event.preventDefault();
			run('play');
		} else if (!event.repeat && event.code === 'KeyV') {
			event.preventDefault();
			if (!lifted()) browse?.(event.shiftKey ? -1 : 1);
		} else if (!event.shiftKey && (event.key === 'PageUp' || event.key === 'PageDown') && at instanceof Element && turns(at)) {
			event.preventDefault();
			// 앞 구간의 단추는 구간을 옮기면 꺼지거나 사라질 수 있다. 이어서 누를 수 있게 무대가 초점을 받는다.
			if (!lifted() && stepSegment({ view: actions.current(), actions }, event.key === 'PageUp' ? -1 : 1)) {
				root.querySelector<HTMLElement>('[data-editor-stage] [data-slot="covered-frame-cover"]')?.focus({ preventScroll: true });
			}
		} else if (!event.shiftKey && !event.repeat && event.code === 'KeyB') {
			event.preventDefault();
			if (actions.current().writable) run('addBeat');
		} else if (!event.shiftKey && !event.repeat && (event.key === 'Delete' || event.key === 'Backspace') &&
			at instanceof Element && at.closest('[data-segment-id],[data-slot="covered-frame-cover"]')) {
			event.preventDefault();
			if (!actions.current().writable || lifted() || refuses('삭제하세요') || elsewhere()) return;
			const view = focused();
			if (clears(view, '삭제하지')) removeSlides({ view, actions });
		}
	}, { signal });

	// 두 단축키와 브라우저 편집 메뉴가 같은 입력을 보낸다. 비동기 읽기 권한을 요구하지 않는다.
	const take = (event: ClipboardEvent) => {
		const cut = event.type === 'cut';
		if (!accepts(event) || !event.clipboardData || window.getSelection()?.toString() || (cut && !actions.current().writable)) return;
		const picked = boxes();
		if (lifted() || (cut && (refuses('잘라내세요') || (!picked.length && elsewhere())))) {
			event.preventDefault();
			return;
		}
		// 속성의 목록에서 고른 상자 없이 복사하면 클립보드를 그대로 둔다. 다른 자리에서는 고른 슬라이드를 담는다.
		if (!picked.length && listed(document.activeElement)) return;
		const view = focused();
		if (cut && !picked.length && !clears(view, '잘라내지')) {
			event.preventDefault();
			return;
		}
		const taken = picked.length ? clipBoxes(view, picked, cut, actions.unstored) : clipChosen(view, cut, actions.unstored);
		if (!taken) return;
		event.preventDefault();
		if (typeof taken === 'string') {
			actions.notify(taken);
			return;
		}
		if (cut && cutTooEarly(actions, taken, picked.length ? '상자를' : undefined)) return;
		event.clipboardData.setData('text/plain', taken.text);
		if (cut && event.clipboardData.getData('text/plain') !== taken.text) {
			actions.notify(`클립보드에 담지 못해 ${picked.length ? '상자를' : '슬라이드를'} 삭제하지 않았습니다.`);
			return;
		}
		if (picked.length) {
			const issue = cut ? removeBoxes({ view, actions }, picked) : '';
			if (cut) settle(issue || []);
			if (!issue) clipped(taken);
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
	let refused = '';

	/**
	 * 누를 때 고른 것의 마지막 구간 뒤에 넣는다. 같은 자리를 누른 앞의 것이 있으면 그 뒤이고, 그 구간이 사라졌으면 지금 고른 구간 뒤다.
	 * 기다리는 사이 다른 일을 시작했거나 다른 것을 고르거나 고치거나 집었으면 넣기만 하고 고른 구간과 초점은 둔다.
	 */
	function insert(text: string, pressed: EditorView) {
		const view = actions.current();
		const after = pressed.chosen.at(-1) ?? null;
		if (!view.writable) {
			refused = view.peek ? '이력을 보고 있어 붙여넣지 않았습니다. 지금 덱으로 돌아와 다시 붙여넣으세요.' : '저장이 잠겨 붙여넣지 않았습니다. 다시 붙여넣으세요.';
			return;
		}
		let end = after;
		for (let next = placed.get(end); next !== undefined; next = placed.get(end)) end = next;
		const op = pastedEdit(text, view, actions.freshId, view.deck.segments.find((row) => row.id === end)?.id);
		if (!op || typeof op === 'string') {
			refused = op ?? '';
			return;
		}
		if (held() || !untouched(view, pressed, arrived)) {
			if (!actions.commit(op)) return;
		} else {
			if (!placeSegments(actions, op)) return;
			arrived = actions.current();
		}
		pasted(view.deck, op, text);
		const last = op.ids.at(-1) ?? '';
		placed.set(after, last).set(end, last);
	}

	/** 붙인 상자는 누를 때 보던 구간의 그 버전에 놓는다. 기다리는 사이 다른 일을 시작했으면 고르지 않는다. */
	function insertBoxes(clip: BoxClip, pressed: EditorView) {
		const view = actions.current();
		if (!view.writable || !pressed.segment) {
			refused = '편집이 잠겨 상자를 붙여넣지 않았습니다. 다시 붙여넣으세요.';
			return;
		}
		if (busy()) {
			refused = busy() + ' 상자를 붙여넣으세요.';
			return;
		}
		const now = view.deck.segments.find(({ id }) => id === pressed.segment?.id);
		if (now && usedId(now) !== usedId(pressed.segment)) {
			refused = '그사이 버전이 바뀌어 상자를 붙여넣지 않았습니다. 다시 붙여넣으세요.';
			return;
		}
		const idle = !held() && view.segment?.id === pressed.segment.id;
		const done = pasteBoxes({ view, actions }, clip, pressed.segment.id);
		if (typeof done === 'string') refused = done;
		else if (idle) stage.chooseBoxes?.(done);
	}

	function later(asked: AskedMedia, place: () => void) {
		waiting++;
		queue = queue.then(async () => {
			if (asked.hashes.length) {
				const done = checking();
				const problem = await session.mediaProblem(asked, signal);
				done();
				if (problem) {
					refused = problem;
					return;
				}
			}
			if (!signal.aborted) place();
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
		const files = stage.pictures && pastedFiles(event.clipboardData);
		if (files) {
			// 넣을 수 없는 화면이면 받는 쪽이 까닭을 알린다.
			event.preventDefault();
			stage.pictures?.(files);
			return;
		}
		if (!view.writable) return;
		const text = event.clipboardData.getData('text/plain');
		const unstored = (ref: string) => !!actions.unstored?.(ref);
		const clip = readBoxes(text, view);
		if (clip !== null) {
			event.preventDefault();
			if (typeof clip === 'string') actions.notify(clip);
			else later(unknownMedia(text, asSegments(clip), view, unstored), () => insertBoxes(clip, view));
			return;
		}
		const op = pastedEdit(text, view, actions.freshId);
		if (op === null) return;
		event.preventDefault();
		if (typeof op === 'string') {
			actions.notify(op);
			return;
		}
		// 고른 것의 뒤에 넣으므로 그 자리가 보여야 한다
		if (!clears(view, '붙여넣지')) return;
		const asked = unknownMedia(text, op.clip.segments, view, unstored);
		if (asked.hashes.length || waiting) later(asked, () => insert(text, view));
		else if (placeSegments(actions, op)) pasted(view.deck, op, text);
	}, { signal });
	return () => events.abort();
}
