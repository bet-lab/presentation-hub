import type { PresenterDeck } from './boot.model.ts';
import { where } from './mark-panel.client.ts';
import type { MarkRequests } from './mark-request.client.ts';
import { markedAt } from './marks.client.ts';
import type { Mark } from './marks.wire.ts';
import { element } from './parts.client.ts';
import { cardLookup } from './review-objects.client.ts';
import { changedVersion, pinPicker, type RequestPins } from './review-pins.client.ts';
import { reviewStore, type ReviewResult } from './review-store.client.ts';
import { sceneKey, unavailable, type ReviewOptions } from './review.client.ts';

type ReviewParts = {
	win: Window;
	deck: PresenterDeck;
	options: Pick<ReviewOptions, 'book' | 'notes' | 'current'>;
	root: HTMLElement;
	detail: HTMLElement;
	list: HTMLElement;
	preview: HTMLElement;
	actions: HTMLElement;
	records: HTMLElement;
	notice: HTMLElement;
	body: HTMLElement;
	action(name: string, click: () => void): HTMLButtonElement;
	refresh(): void;
	rehearse(at: number): void;
};

export type LiveReview = (parts: ReviewParts) => ReturnType<typeof createLiveReview>;

const checking = '열린 판을 확인하고 있습니다.';
const failed = '열린 판과 장면을 확인할 수 없습니다. 두 창을 다시 열어 확인하세요.';
const pending = '요청 전송 중이거나 결과를 받지 못했습니다. 다시 보내지 않고 요청 목록에서 확인하세요.';
const adding = '저장 중이거나 결과를 받지 못했습니다. 다시 추가하지 않고 편집기에서 노트를 확인하세요.';
const status = (value: string | undefined | null) => value === 'done' ? '답변 완료' : value === 'doing' ? '처리 중' : '접수됨';
function message(result: ReviewResult): string {
	switch (result.state) {
		case 'error': return result.message;
		case 'sent': return '요청 ' + status(result.status);
		case 'added': return '노트에 추가했습니다.';
		case 'adding': return adding;
		case 'pending': return pending;
		case 'unread': return '보낸 요청을 읽을 수 없습니다. 요청 목록에서 확인하세요.';
		case 'invalid': return '메모 길이와 표시한 영역을 확인하세요.';
		case 'offline': return '덱을 읽을 수 없습니다. 연결을 확인하세요.';
		case 'refused': return result.reason ? '요청을 저장하지 않았습니다. ' + result.reason : '요청을 저장하지 못했습니다 (' + result.http + '). 쓰기 권한과 대상을 확인하세요.';
		case 'changed': return changedVersion;
		case 'stale': return '표시가 바뀌었거나 현재 판과 쓰기 권한을 확인할 수 없습니다. 기록과 편집기를 확인하세요.';
		default: return unavailable;
	}
}

/** 허브의 발표자 보기에서만 편집기, 노트 추가, 공동 요청과 답변을 연결한다. */
export function createLiveReview(parts: ReviewParts, requests: MarkRequests | undefined, pins?: RequestPins) {
	const { win, deck, options, root, detail, list, preview, actions, records, notice, body, action, refresh, rehearse } = parts;
	const { book, notes } = options;
	const doc = root.ownerDocument;
	const store = reviewStore(win, deck, book, requests);
	// 같은 장면을 다시 그려도 라이브 영역은 그대로 둔다.
	const editorNotice = element(doc, 'p', 'ph-review-editor-notice');
	editorNotice.setAttribute('aria-live', 'polite');
	actions.after(editorNotice);
	let editorItem: Mark | undefined;
	let active: Mark | undefined;
	let moving: Mark | undefined;
	let back: string | undefined;
	let confirming = false;
	let onPicture: (() => void) | undefined;
	let picker: ReturnType<typeof pinPicker> | undefined;
	let step = 0;
	const results = new Map<string, ReviewResult>();
	const link = (name: string, href: string) => {
		const a = element(doc, 'a', '', name);
		a.href = href;
		a.target = '_blank';
		a.rel = 'noopener';
		return a;
	};
	function clearEditorNotice() {
		editorItem = undefined;
		editorNotice.textContent = '';
	}
	function stopMoving() {
		moving = undefined;
		clearEditorNotice();
	}
	const jump = (item: Mark, edit: boolean) => {
		const at = markedAt(deck, book.scope, item);
		if (!requests || at === null || !options.current()) return;
		const turn = ++step;
		const feedback = edit ? editorNotice : notice;
		moving = item;
		editorItem = edit ? item : undefined;
		notice.textContent = '';
		editorNotice.textContent = '';
		feedback.textContent = checking;
		const target = edit ? requests.editor(item) : requests.current(item);
		void target.then((destination) => {
			if (turn !== step || moving !== item || !options.current()) return;
			moving = undefined;
			if (!destination) {
				clearEditorNotice();
				notice.textContent = failed;
				return;
			}
			if (destination === true) {
				notice.textContent = '';
				return rehearse(at);
			}
			if (typeof destination !== 'string') {
				editorNotice.textContent = '편집기에 아직 반영되지 않았습니다. 자동 저장이 끝나면 다시 열어 주세요.';
				return;
			}
			const tab = win.open('about:blank', '_blank');
			if (!tab) {
				editorNotice.textContent = '새 탭을 열 수 없습니다. 팝업을 허용한 뒤 다시 시도하세요.';
				return;
			}
			clearEditorNotice();
			tab.opener = null;
			tab.location.replace(destination);
		});
	};

	function cancel() {
		if (!active) return false;
		const origin = back;
		back = undefined;
		active = undefined;
		delete root.dataset.composing;
		confirming = false;
		refresh();
		const target = body.querySelector<HTMLElement>('[data-focus="' + origin + '"]') ?? list.querySelector<HTMLElement>('[aria-pressed=true]');
		target?.focus();
		return true;
	}

	function open(item: Mark, kind: 'note' | 'request', origin: HTMLElement) {
		const at = markedAt(deck, book.scope, item);
		if (at === null || !options.current() || !book.stored(item) || store.state(item) !== 'unsent') {
			notice.textContent = book.stored(item) ? failed : unavailable;
			return;
		}
		const draft = kind === 'note' ? notes.preview?.(deck.stops[at], item.memo) : undefined;
		if (kind === 'note' && (!draft || typeof draft === 'string')) {
			notice.textContent = draft ?? '이 문서에서는 노트를 저장할 수 없습니다.';
			return;
		}
		const note = typeof draft === 'object' ? draft : null;
		step++;
		stopMoving();
		active = item;
		root.dataset.composing = '';
		back = origin.dataset.focus;
		actions.hidden = true;
		list.inert = true;
		notice.textContent = '';
		const title = element(doc, 'div', 'ph-review-heading');
		title.append(element(doc, 'h3', '', note ? note.label + '에 추가' : '수정 요청'), element(doc, 'strong', '', where(item.target)));
		const text = element(doc, 'p', 'ph-review-text', note ? note.text.slice(0, -item.memo.length) : item.memo);
		if (note) text.append(element(doc, 'mark', '', item.memo));
		const scope = item.workspace ? '실험 ' + item.workspace : '라이브';
		const destination = element(doc, 'p', 'ph-mark-meta', scope + ' · 열린 판 · 덱 ' + item.deck + ' · 구간 ' + item.target.segmentId);
		const guide = element(doc, 'p', 'ph-mark-meta', note
			? '기존 노트 끝에 이 메모만 추가합니다. 저장하면 이 메모는 요청으로 보낼 수 없습니다.'
			: '이 메모와 표시만 공유합니다. 보내면 노트에 추가할 수 없습니다.');
		const buttons = element(doc, 'div', 'ph-review-actions');
		const leave = action('취소', cancel);
		leave.className = 'ph-review-cancel';
		const send = action(note ? '추가 저장' : '요청 보내기', () => void submit());
		send.className = 'ph-review-primary';
		buttons.append(leave, send);
		body.replaceChildren(title, destination, text, guide, buttons);
		records.scrollTop = 0;
		if (!note && pins && requests) {
			onPicture = () => {
				if (picker || confirming) return;
				const lookup = cardLookup(preview, deck, item.target, pins, () => requests.checkPicture(item));
				picker = pinPicker(preview, deck.canvas, pins, lookup, (state) => {
					send.disabled = state !== 'ready';
					if (state === 'changed') {
						guide.textContent = '이 메모는 기록에 남습니다.';
						leave.focus({ preventScroll: true });
					}
				});
				const marked = element(doc, 'div', 'ph-review-actions');
				marked.append(picker.summary, picker.undo, picker.cancel);
				guide.before(picker.help, marked, picker.choices, picker.captions);
			};
			if (preview.querySelector('img')) onPicture();
		}
		const submit = async () => {
			if (confirming || active !== item || picker?.waiting() || send.disabled) return;
			confirming = true;
			send.disabled = true;
			picker?.close();
			leave.textContent = '목록으로';
			notice.textContent = note ? '노트를 저장하고 있습니다.' : '요청을 보내고 있습니다.';
			records.scrollTop = 0;
			const turn = step;
			const result = await store.commit(item, note ?? picker?.list.slice() ?? [], () =>
				turn === step && active === item && options.current());
			if (turn !== step || active !== item) {
				if (!active) refresh();
				return;
			}
			results.set(item.id, result);
			cancel();
			const entry = body.querySelector<HTMLElement>('[data-entry="' + item.id + '"]');
			entry?.focus();
		};
		leave.focus({ preventScroll: true });
		detail.scrollTop = 0;
	}

	function result(item: Mark, row: HTMLElement, tools: HTMLElement, feedback: HTMLElement) {
		const state = store.state(item);
		const result = results.get(item.id);
		if (state === 'sent' || state === 'pending') {
			const last = store.status(item);
			feedback.textContent = state === 'pending' ? pending : last ? '요청 ' + status(last) : '보낸 요청';
			if (!requests) return 'shown';
			const follow = action('답변 확인', async () => {
				follow.disabled = true;
				feedback.textContent = '요청을 확인하고 있습니다.';
				const answer = await store.check(item);
				results.set(item.id, answer);
				if (row.isConnected) {
					feedback.textContent = message(answer);
					if (answer.state === 'sent' && answer.reply) feedback.append(element(doc, 'p', 'ph-mark-memo', answer.reply));
					follow.disabled = false;
					follow.focus();
				}
			});
			if (result?.state === 'unread') feedback.textContent = message(result);
			if (result?.state === 'sent' && result.reply) feedback.append(element(doc, 'p', 'ph-mark-memo', result.reply));
			tools.append(follow, link('요청 목록', requests.list));
		} else if (state === 'adding' || state === 'added') {
			feedback.textContent = state === 'added' ? '노트에 추가함' : adding;
		} else if (state === 'blocked' && store.record(item)) {
			feedback.textContent = unavailable;
		} else return state;
		return 'shown';
	}

	const stopWatching: (() => void)[] = [];
	function offer(item: Mark, tools: HTMLElement, feedback: HTMLElement) {
		const result = results.get(item.id);
		const note = action('노트에 추가', () => open(item, 'note', note));
		note.disabled = true;
		if (notes.watchWrite) stopWatching.push(notes.watchWrite((enabled) => {
			note.disabled = !enabled || !options.current();
		}));
		const request = action('수정 요청', () => open(item, 'request', request));
		tools.append(note, request);
		if (result) feedback.textContent = message(result);
	}

	return {
		store, result, offer, cancel: () => picker?.cancelPick() || cancel(),
		composing: () => !!active,
		show: () => onPicture?.(),
		release() {
			picker?.close();
			picker = undefined;
			onPicture = undefined;
			for (const stop of stopWatching.splice(0)) stop();
		},
		stopMoving,
		jump: (item: Mark) => jump(item, false),
		editor(item: Mark, linked: boolean) {
			if (!requests) return;
			const edit = action('편집기 열기', () => jump(item, true));
			edit.className = 'ph-review-editor';
			const external = element(doc, 'span', '', ' ↗');
			external.setAttribute('aria-hidden', 'true');
			edit.append(external);
			edit.title = '편집기에서 새 탭으로 열기';
			edit.disabled = !linked;
			actions.append(edit);
			return edit;
		},
		refreshDraft(linked: boolean) {
			if (!active) return false;
			if (!book.stored(active) || !linked || (!confirming && store.state(active) !== 'unsent')) {
				picker?.close();
				onPicture = undefined;
				notice.textContent = '선택한 메모나 연결 상태가 바뀌었습니다. 목록으로 돌아가 확인하세요.';
				const submit = body.querySelector<HTMLButtonElement>('.ph-review-primary');
				if (submit) submit.disabled = true;
			}
			return true;
		},
		refresh(marks: readonly Mark[], selected: string, rows: Mark[], linked: boolean) {
			// pageshow나 다른 창의 저장 알림은 같은 기록도 새 객체로 읽는다. 선택한 장면과 표시가 남아 있으면 판 확인을 계속한다.
			const shown = (item: Mark) => linked && selected === sceneKey(item) && rows.some((row) => row.id === item.id);
			if (moving && !shown(moving)) moving = undefined;
			if (editorItem && !shown(editorItem)) clearEditorNotice();
			const ids = new Set(marks.map((item) => item.id));
			results.forEach((_, id) => { if (!ids.has(id)) results.delete(id); });
			notice.textContent = moving && moving !== editorItem ? checking : '';
		},
		close() {
			step++;
			stopMoving();
			active = undefined;
			delete root.dataset.composing;
			confirming = false;
			results.clear();
		}
	};
}
