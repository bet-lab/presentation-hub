import type { PresenterDeck } from './boot.model.ts';
import type { TileStep } from './keys.client.ts';
import { when, where } from './mark-panel.client.ts';
import { markedAt, type MarkBook } from './marks.client.ts';
import type { Mark } from './marks.wire.ts';
import type { Notes } from './notes.client.ts';
import { button, element } from './parts.client.ts';
import type { LiveReview } from './review-live.client.ts';
import { reviewMemory } from './review-store.client.ts';
import { clockText } from './timer.client.ts';

export type ReviewOptions = {
	book: MarkBook;
	notes: Notes;
	edit(item: Mark, restore: () => void): void;
	live?: LiveReview | undefined;
	current(): boolean;
};

export const sceneKey = ({ revision, target: p }: Mark) => JSON.stringify([revision, p.segmentId, p.beat, p.progress, p.segment, p.at]);
const other = '다른 판의 기록입니다. 원래 장면과 메모만 볼 수 있습니다.';
export const unavailable = '브라우저 저장소와 잠금 권한을 확인하세요. 노트와 요청 목록에서 이전 결과를 확인할 수 있습니다.';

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
	const { book } = options;
	const doc = panel.ownerDocument;
	const win = doc.defaultView;
	if (!win) return;
	const root = element(doc, 'div', 'ph-review');
	const list = element(doc, 'div', 'ph-review-list');
	list.setAttribute('role', 'group');
	list.setAttribute('aria-label', '표시한 장면');
	const detail = element(doc, 'div', 'ph-review-detail');
	const visual = element(doc, 'div', 'ph-review-visual');
	const preview = element(doc, 'div', 'ph-review-preview');
	const fallback = element(doc, 'span', '');
	preview.append(fallback);
	const label = element(doc, 'div', 'ph-review-heading');
	const heading = element(doc, 'h3', '');
	const location = element(doc, 'p', 'ph-mark-meta');
	const actions = element(doc, 'div', 'ph-review-actions');
	label.append(heading, location);
	visual.append(label, preview, actions);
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
	let linked = false;
	let original: HTMLElement | null = null;
	const action = (name: string, click: () => void) => {
		const control = button(doc, '', name);
		control.addEventListener('click', click);
		return control;
	};
	const live = options.live?.({ win, deck, options, root, detail, list, preview, actions, records, notice, body, action, refresh, rehearse });
	const store = live?.store ?? reviewMemory(win, book);
	const release = () => {
		const image = preview.querySelector('img');
		if (image) original?.append(image);
		original = null;
		preview.replaceChildren(fallback);
		live?.release();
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
		live?.show();
	};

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
		const feedback = element(doc, 'div', 'ph-review-result');
		feedback.setAttribute('aria-live', 'polite');
		const confirmed = action('다시 발표해 확인함', () => {
			const value = !store.confirmed(item);
			if (store.confirm(item, value)) confirmed.setAttribute('aria-pressed', String(value));
			else feedback.textContent = '확인 여부를 저장하지 못했습니다. 브라우저 저장소를 확인하세요.';
		});
		confirmed.setAttribute('aria-pressed', String(store.confirmed(item)));
		confirmed.className = 'ph-review-confirmed';
		const state = live?.result(item, row, tools, feedback);
		if (state !== 'shown') {
			const edit = action(item.memo ? '메모 편집' : '메모 추가', () => {
				live?.stopMoving();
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
				if (!live?.store.requests || !deck.source?.screen) feedback.textContent = '저장한 덱의 발표자 보기에서 노트와 요청을 쓸 수 있습니다.';
				else if (state === 'blocked') feedback.textContent = unavailable;
				else if (linked) live.offer(item, tools, feedback);
			}
		}
		tools.append(confirmed);
		tools.querySelectorAll('button').forEach((control) => { control.dataset.focus = item.id + control.textContent; });
		row.append(feedback, tools);
		return row;
	}

	/** 열린 목록을 다시 그리고 같은 대상의 실행 단추가 살아 있으면 초점을 되돌린다. 작성 중에는 초안을 유지한다. */
	function refresh() {
		if (root.hidden) return;
		const marks = book.list();
		if (live?.refreshDraft(linked)) return;
		const focus = doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
		const focused = list.contains(focus);
		const focusedEditor = focus?.classList.contains('ph-review-editor') && rows[0];
		const focusedAgain = focus?.classList.contains('ph-review-primary') && actions.contains(focus) && rows[0];
		const { groups, runs } = groupedMarks(marks);
		selected = groups.has(selected) ? selected : (groups.keys().next().value ?? '');
		rows = groups.get(selected) ?? [];
		live?.refresh(marks, selected, rows, linked);
		release();
		list.inert = false;
		list.replaceChildren();
		for (const [key, items] of groups) {
			const first = items[0];
			const group = action('', () => {
				if (live?.composing()) return;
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
		if (!live) notice.textContent = '';
		const item = rows[0];
		root.toggleAttribute('data-empty', !item);
		visual.hidden = !item;
		if (item) {
			const current = markedAt(deck, book.scope, item) !== null;
			heading.textContent = where(item.target);
			location.title = '구간 ' + item.target.segmentId;
			location.textContent = (current ? '' : location.title + ' · ') + '진행도 ' + Number((item.target.progress * 100).toFixed(2)) + '%';
			preview.hidden = !current || !deck.pictures;
			if (current) {
				const local = item.baked || new URL(deck.frame.href).searchParams.has('copy');
				const again = action('여기서 다시 연습', () => {
					if (!local) return live?.jump(item);
					const at = markedAt(deck, book.scope, item);
					if (at !== null && options.current()) rehearse(at);
				});
				again.className = 'ph-review-primary';
				again.disabled = !linked || (!local && !live?.store.requests);
				actions.append(again);
				const edit = live?.editor(item, linked);
				if (linked && focusedEditor && selected === sceneKey(focusedEditor)) edit?.focus({ preventScroll: true });
				if (focusedAgain && selected === sceneKey(focusedAgain) && !again.disabled && options.current()) {
					again.focus({ preventScroll: true });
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
		live?.close();
		root.hidden = true;
		release();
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
		close, cancel: () => live?.cancel() ?? false, show,
		draw() {
			const next = options.current();
			if (next !== linked) {
				linked = next;
				refresh();
			}
		},
		keepScroll() {
			if (root.hidden || live?.composing()) return;
			const top = detail.scrollTop;
			const recordTop = records.scrollTop;
			return () => {
				detail.scrollTop = top;
				records.scrollTop = recordTop;
			};
		},
		move(dir: TileStep, filter: HTMLButtonElement) {
			// 복구할 때 같은 장면을 다시 누르면 읽던 메모가 맨 위로 돌아간다.
			if (dir === 'here') {
				const cancel = body.querySelector<HTMLElement>('.ph-review-cancel');
				if (cancel) cancel.focus();
				else (list.querySelector<HTMLElement>('[aria-pressed=true]') ?? filter).focus({ preventScroll: true });
				return;
			}
			if (live?.composing()) return;
			const groups = [...list.querySelectorAll('button')];
			const index = groups.findIndex((item) => item.tabIndex === 0);
			const last = groups.length - 1;
			const next = dir === 'first' ? 0 : dir === 'last' ? last :
				index + (dir === 'up' || dir === 'left' ? -1 : 1);
			groups[Math.max(0, Math.min(last, next))]?.click();
		},
		stop() { close(); unsubscribe(); unwatch(); }
	};
}
