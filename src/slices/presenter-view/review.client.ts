import type { PresenterDeck } from './boot.model.ts';
import type { TileStep } from './keys.client.ts';
import { when, where } from './mark-panel.client.ts';
import { markedAt, type MarkBook } from './marks.client.ts';
import type { Mark } from './marks.wire.ts';
import type { Notes } from './notes.client.ts';
import { button, element } from './parts.client.ts';
import { pinPicker, type RequestPins } from './review-pins.client.ts';
import { reviewStore, type ReviewResult } from './review-store.client.ts';
import { clockText } from './timer.client.ts';

export type ReviewOptions = {
	book: MarkBook;
	notes: Notes;
	edit(item: Mark, restore: () => void): void;
	requestPins?: RequestPins | undefined;
	current(): boolean;
};

const sceneKey = ({ revision, target: p }: Mark) => JSON.stringify([revision, p.segmentId, p.beat, p.progress, p.segment, p.at]);
const other = '다른 판의 기록입니다. 원래 장면과 메모만 볼 수 있습니다.';
const checking = '열린 판을 확인하고 있습니다.';
const failed = '열린 판과 장면을 확인할 수 없습니다. 두 창을 다시 열어 확인하세요.';
const unavailable = '브라우저 저장소와 잠금 권한을 확인하세요. 노트와 요청 목록에서 이전 결과를 확인할 수 있습니다.';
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
		case 'refused': return '요청을 저장하지 못했습니다 (' + result.http + '). 쓰기 권한과 대상을 확인하세요.';
		case 'stale': return '표시가 바뀌었거나 현재 판과 쓰기 권한을 확인할 수 없습니다. 기록과 편집기를 확인하세요.';
		default: return unavailable;
	}
}

/** 기록은 최신 것부터 오고 회차는 처음 표시한 순서대로 센다. 같은 장면이라도 다른 판은 합치지 않는다. */
export function groupedMarks(marks: readonly Mark[]) {
	const runs = new Map<string, number>();
	for (const item of marks.toReversed()) if (!runs.has(item.run)) runs.set(item.run, runs.size + 1);
	return { runs, groups: Map.groupBy(marks, sceneKey) };
}

export function createReview(
	panel: HTMLElement, deck: PresenterDeck, options: ReviewOptions,
	picture: (at: number) => HTMLImageElement | 'missing' | 'stale' | null, rehearse: (at: number) => void
) {
	const { book, notes } = options;
	const doc = panel.ownerDocument;
	const win = doc.defaultView;
	if (!win) return;
	const store = reviewStore(win, deck, book);
	const root = element(doc, 'div', 'ph-review');
	const list = element(doc, 'div', 'ph-review-list');
	list.setAttribute('role', 'group');
	list.setAttribute('aria-label', '표시한 장면');
	const detail = element(doc, 'div', 'ph-review-detail');
	const visual = element(doc, 'div', 'ph-review-visual');
	const preview = element(doc, 'div', 'ph-review-preview');
	const fallback = element(doc, 'span', '');
	preview.append(fallback);
	const heading = element(doc, 'h3', '');
	const location = element(doc, 'p', 'ph-mark-meta');
	const actions = element(doc, 'div', 'ph-review-actions');
	visual.append(heading, location, preview, actions);
	const records = element(doc, 'div', 'ph-review-records');
	const notice = element(doc, 'p', 'ph-review-notice');
	notice.setAttribute('aria-live', 'polite');
	const body = element(doc, 'div', 'ph-review-body');
	records.append(notice, body);
	detail.append(visual, records);
	root.append(list, detail);
	root.hidden = true;
	panel.append(root);

	let selected = '';
	let rows: Mark[] = [];
	let active: Mark | undefined;
	let moving: Mark | undefined;
	let back: string | undefined;
	let confirming = false;
	let linked = false;
	let original: HTMLElement | null = null;
	let onPicture: (() => void) | undefined;
	let step = 0;
	const results = new Map<string, ReviewResult>();
	const action = (name: string, click: () => void) => {
		const control = button(doc, '', name);
		control.addEventListener('click', click);
		return control;
	};
	const release = () => {
		const image = preview.querySelector('img');
		if (image) original?.append(image);
		original = null;
		preview.replaceChildren(fallback);
		onPicture = undefined;
	};
	// 그림 주소는 해독 후 폐기되므로 전체 보기에서 받은 요소 하나만 옮겨 쓴다.
	const show = () => {
		const item = rows[0];
		if (root.hidden || !item || original) return;
		const at = markedAt(deck, book.scope, item);
		if (at === null) return;
		const image = picture(at);
		if (!image || typeof image === 'string') {
			fallback.textContent = image === 'stale' ? '판이 달라 그림을 열 수 없습니다.' :
				image === 'missing' ? '그림을 불러올 수 없습니다.' : '장면을 불러오고 있습니다.';
			return;
		}
		original = image.parentElement;
		preview.replaceChildren(image);
		onPicture?.();
	};
	const link = (name: string, href: string) => {
		const a = element(doc, 'a', '', name);
		a.href = href;
		a.target = '_blank';
		a.rel = 'noopener';
		return a;
	};
	const jump = (item: Mark, edit: boolean) => {
		const at = markedAt(deck, book.scope, item);
		if (at === null || !options.current()) return;
		const turn = ++step;
		moving = item;
		if (!edit && (item.baked || new URL(deck.frame.href).searchParams.has('copy'))) return rehearse(at);
		notice.textContent = checking;
		void store.requests?.editor(item).then((url) => {
			if (turn !== step || moving !== item || !options.current()) return;
			moving = undefined;
			notice.textContent = '';
			if (!url) {
				notice.textContent = failed;
				return;
			}
			if (!edit) return rehearse(at);
			const tab = win.open('about:blank', '_blank');
			if (!tab) {
				notice.textContent = '새 탭을 열 수 없습니다. 팝업을 허용한 뒤 다시 시도하세요.';
				return;
			}
			tab.opener = null;
			tab.location.replace(url);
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
		moving = undefined;
		active = item;
		root.dataset.composing = '';
		back = origin.dataset.focus;
		actions.hidden = true;
		list.inert = true;
		notice.textContent = '';
		const title = element(doc, 'h3', '', note ? note.label + '에 추가' : '수정 요청');
		const text = element(doc, 'p', 'ph-review-text', note ? note.text.slice(0, -item.memo.length) : item.memo);
		if (note) text.append(element(doc, 'mark', '', item.memo));
		const destination = element(doc, 'p', 'ph-mark-meta', (item.workspace ? '작업 공간 ' + item.workspace : '라이브') + ' · ' + item.deck + ' · ' + where(item.target) + ' · ' + item.target.segmentId);
		const guide = element(doc, 'p', 'ph-mark-meta', note
			? '기존 노트 끝에 이 메모만 추가합니다. 저장하면 이 메모는 요청으로 보낼 수 없습니다.'
			: '이 메모와 선택한 영역만 공동 요청 목록에 남습니다. 보내면 노트에 다시 추가할 수 없습니다.');
		const buttons = element(doc, 'div', 'ph-review-actions');
		const leave = action('취소', cancel);
		const send = action(note ? '추가 저장' : '요청 보내기', () => void submit());
		send.className = 'ph-review-primary';
		buttons.append(leave, send);
		body.replaceChildren(title, destination, text, guide, buttons);
		records.scrollTop = 0;
		let picker: ReturnType<typeof pinPicker> | undefined;
		const pins = options.requestPins;
		if (!note && pins) {
			onPicture = () => {
				if (picker || confirming) return;
				picker = pinPicker(preview, deck.canvas, pins);
				const marked = element(doc, 'div', 'ph-review-actions');
				marked.append(picker.summary, picker.undo);
				guide.before(picker.help, marked);
			};
			if (original) onPicture();
		}
		const submit = async () => {
			if (confirming || active !== item) return;
			confirming = true;
			send.disabled = true;
			if (picker) picker.surface.disabled = picker.undo.disabled = true;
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

	function entry(item: Mark, run: number | undefined, current: boolean) {
		const row = element(doc, 'div', 'ph-review-entry');
		row.dataset.entry = item.id;
		row.tabIndex = -1;
		const meta = [run + '회차', item.clockWaiting ? '재기 전' : clockText(item.elapsedMs), when.format(item.createdAt)];
		if (item.from) meta.push(where(item.from) + '에서 전환');
		row.setAttribute('role', 'group');
		row.setAttribute('aria-label', meta.join(' · '));
		row.append(element(doc, 'p', 'ph-mark-meta', meta.join(' · ')));
		if (item.memo) row.append(element(doc, 'p', 'ph-mark-memo', item.memo));
		const tools = element(doc, 'div', 'ph-review-actions');
		const state = store.state(item);
		const feedback = element(doc, 'div', 'ph-review-result');
		feedback.setAttribute('aria-live', 'polite');
		const result = results.get(item.id);
		const confirmed = action('다시 발표해 확인함', () => {
			const value = !store.confirmed(item);
			if (store.confirm(item, value)) confirmed.setAttribute('aria-pressed', String(value));
			else feedback.textContent = '확인 여부를 저장하지 못했습니다. 브라우저 저장소를 확인하세요.';
		});
		confirmed.setAttribute('aria-pressed', String(store.confirmed(item)));
		confirmed.className = 'ph-review-confirmed';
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
		if (state === 'sent' || state === 'pending') {
			const last = store.status(item);
			feedback.textContent = state === 'pending' ? pending : last ? '요청 ' + status(last) : '보낸 요청';
			if (result?.state === 'unread') feedback.textContent = message(result);
			if (result?.state === 'sent' && result.reply) feedback.append(element(doc, 'p', 'ph-mark-memo', result.reply));
			tools.append(follow);
			if (store.requests) tools.append(link('요청 목록', store.requests.list));
		} else if (state === 'adding' || state === 'added') {
			feedback.textContent = state === 'added' ? '노트에 추가함' : adding;
		} else {
			const edit = action(item.memo ? '메모 편집' : '메모 추가', () => {
				moving = undefined;
				notice.textContent = '';
				// 저장 알림이 앞서 새로 그린 단추에 초점을 돌려준다.
				options.edit(item, () => {
					if (root.hidden) return;
					const target = body.querySelector<HTMLElement>('[data-entry="' + item.id + '"] button');
					(target ?? list.querySelector<HTMLElement>('[aria-pressed=true]'))?.focus();
				});
			});
			tools.append(edit);
			if (book.temporary(item)) feedback.textContent = '이 창에만 보관 중입니다. 기록에서 내보내세요.';
			else if (current && item.memo) {
				if (!store.requests || !deck.source?.screen) feedback.textContent = '저장한 덱의 발표자 보기에서 노트와 요청을 쓸 수 있습니다.';
				else if (state === 'blocked') feedback.textContent = unavailable;
				else if (linked) {
					const note = action('노트에 추가', () => open(item, 'note', note));
					const request = action('수정 요청', () => open(item, 'request', request));
					tools.append(note, request);
					if (result) feedback.textContent = message(result);
				}
			}
		}
		tools.append(confirmed);
		tools.querySelectorAll('button').forEach((control) => { control.dataset.focus = item.id + control.textContent; });
		row.append(feedback, tools);
		return row;
	}

	function refresh() {
		if (root.hidden) return;
		const marks = book.list();
		if (active) {
			if (!book.stored(active) || !linked || (!confirming && store.state(active) !== 'unsent')) {
				notice.textContent = '선택한 메모나 연결 상태가 바뀌었습니다. 목록으로 돌아가 확인하세요.';
				const submit = body.querySelector<HTMLButtonElement>('.ph-review-primary');
				if (submit) submit.disabled = true;
			}
			return;
		}
		const focus = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
		const focused = list.contains(focus);
		const { groups, runs } = groupedMarks(marks);
		selected = groups.has(selected) ? selected : (groups.keys().next().value ?? '');
		rows = groups.get(selected) ?? [];
		// pageshow나 다른 창의 저장 알림은 같은 기록도 새 객체로 읽는다. 선택한 장면과 표시가 남아 있으면 판 확인을 계속한다.
		if (moving && (!linked || selected !== sceneKey(moving) || !rows.some((row) => row.id === moving?.id))) moving = undefined;
		release();
		const ids = new Set(marks.map((item) => item.id));
		results.forEach((_, id) => { if (!ids.has(id)) results.delete(id); });
		list.inert = false;
		list.replaceChildren();
		for (const [key, items] of groups) {
			const first = items[0];
			const group = action('', () => {
				if (active) return;
				selected = key;
				detail.scrollTop = 0;
				refresh();
				records.scrollTop = 0;
				list.querySelector<HTMLElement>('[aria-pressed=true]')?.focus();
			});
			group.className = 'ph-review-group';
			group.setAttribute('aria-pressed', String(key === selected));
			group.tabIndex = key === selected ? 0 : -1;
			const past = markedAt(deck, book.scope, first) === null;
			group.append(element(doc, 'strong', '', where(first.target)), element(doc, 'span', '', (past ? '다른 판 · ' : '') + '표시 ' + items.length + '개'));
			list.append(group);
		}
		actions.replaceChildren();
		actions.hidden = false;
		notice.textContent = moving ? checking : '';
		const item = rows[0];
		root.toggleAttribute('data-empty', !item);
		visual.hidden = !item;
		if (item) {
			const current = markedAt(deck, book.scope, item) !== null;
			heading.textContent = where(item.target);
			location.textContent = item.target.segmentId + ' · 진행도 ' + Number((item.target.progress * 100).toFixed(2)) + '%';
			preview.hidden = !current || !deck.pictures;
			if (current) {
				const again = action('여기서 다시 연습', () => jump(item, false));
				again.className = 'ph-review-primary';
				again.disabled = !linked || (!item.baked && !store.requests && !new URL(deck.frame.href).searchParams.has('copy'));
				actions.append(again);
				if (store.requests) {
					const edit = action('고치기', () => jump(item, true));
					edit.title = '편집기에서 새 탭으로 열기';
					edit.disabled = !linked;
					actions.append(edit);
				}
			} else notice.textContent = other;
			body.replaceChildren(...rows.map((mark) => entry(mark, runs.get(mark.run), current)));
			show();
		} else {
			body.replaceChildren(element(doc, 'p', '', book.unreadable() ? unavailable : '아직 표시한 장면이 없습니다. M으로 표시하고 R로 메모를 남기세요.'));
		}
		if (focused) list.querySelector<HTMLElement>('[aria-pressed=true]')?.focus();
		else if (focus?.dataset.focus) body.querySelector<HTMLElement>('[data-focus="' + focus.dataset.focus + '"]')?.focus({ preventScroll: true });
	}
	const unsubscribe = book.subscribe(refresh);
	const unwatch = store.watch(refresh);
	const close = () => {
		step++;
		moving = undefined;
		root.hidden = true;
		release();
		active = undefined;
		delete root.dataset.composing;
		confirming = false;
		results.clear();
		body.replaceChildren();
		list.replaceChildren();
		rows = [];
	};
	return {
		open() {
			root.hidden = false;
			refresh();
			list.querySelector<HTMLElement>('[aria-pressed=true]')?.focus();
		},
		close, cancel, show,
		draw() {
			const next = options.current();
			if (next !== linked) {
				linked = next;
				refresh();
			}
		},
		move(dir: TileStep) {
			if (active) return;
			const groups = [...list.querySelectorAll('button')];
			const index = groups.findIndex((item) => item.tabIndex === 0);
			const last = groups.length - 1;
			const next = dir === 'first' ? 0 : dir === 'last' ? last :
				index + (dir === 'up' || dir === 'left' ? -1 : dir === 'here' ? 0 : 1);
			groups[Math.max(0, Math.min(last, next))]?.click();
		},
		stop() { close(); unsubscribe(); unwatch(); }
	};
}
