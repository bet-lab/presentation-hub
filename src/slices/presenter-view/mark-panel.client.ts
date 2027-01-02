// 발표자 창에만 있는 조작부. 발표 명령이나 대본 저장을 받지 않는다.
import type { PresenterDeck } from './boot.model.ts';
import { markedAt, newMark, type MarkBook, type markTarget } from './marks.client.ts';
import type { Mark, MarkPoint } from './marks.wire.ts';
import { button, element, setTool } from './parts.client.ts';
import type { MarkHistory } from './review-store.client.ts';
import { clockText } from './timer.client.ts';

type Place = ReturnType<typeof markTarget>;
export const where = (point: MarkPoint) => `슬라이드 ${point.page ?? point.segment + 1} · 장면 ${point.beat + 1}`;
const temporaryText = '이 창에만 보관합니다. 창을 닫기 전에 기록을 내보내세요.';
const deleteFailed = '지우지 못했습니다. 다른 창의 변경이나 브라우저 저장 설정을 확인하세요.';
export const when = new Intl.DateTimeFormat('ko', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' });

function download(doc: Document, book: MarkBook) {
	const link = element(doc, 'a', '');
	const file = new Blob([JSON.stringify({ version: 1, marks: book.list() }, null, 2)], { type: 'application/json' });
	link.href = URL.createObjectURL(file);
	link.download = book.scope.deck + '-rehearsal.json';
	link.click();
	setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function createMarkPanel(
	{ nav, stops, layout }: { nav: HTMLElement; stops: readonly HTMLButtonElement[]; layout: { work: HTMLElement } },
	deck: PresenterDeck, book: MarkBook,
	stamp: (place: NonNullable<Place>) => { place: NonNullable<Place>; elapsedMs: number },
	review?: MarkHistory
) {
	const doc = nav.ownerDocument;
	const tools = element(doc, 'div', 'ph-mark-tools');
	const shortcut = (text: string, key: string) => {
		const control = button(doc, '', '');
		setTool(control, text, key);
		control.setAttribute('aria-keyshortcuts', key);
		control.disabled = true;
		tools.append(control);
		return control;
	};
	const mark = shortcut('표시', 'M');
	const memo = shortcut('개인 메모', 'R');
	memo.setAttribute('aria-description', '이 브라우저에만 저장하는 개인 메모');
	const history = button(doc, 'ph-tool ph-mark-history', '');
	const total = element(doc, 'span', '', '기록 0개');
	const count = element(doc, 'span', 'ph-tool-value');
	count.ariaHidden = 'true';
	history.append(total, count);
	tools.append(history);
	nav.querySelector('.ph-presenter-strip')?.before(tools);

	const toast = element(doc, 'div', 'ph-mark-toast');
	const message = element(doc, 'span', '');
	message.setAttribute('role', 'status');
	const undo = button(doc, '', '실행 취소');
	undo.hidden = true;
	toast.append(message, undo);
	toast.hidden = true;
	layout.work.append(toast);
	let timeout: ReturnType<typeof setTimeout> | undefined;
	let undoTarget: Mark | null = null;
	const recent = new Map<string, string>();
	let place: Place = null;
	let hasEntries = false;
	const hide = () => {
		clearTimeout(timeout);
		toast.hidden = true;
		undoTarget = null;
	};
	const tell = (text: string, target: Mark | null = null) => {
		hide();
		undoTarget = target;
		undo.hidden = !target;
		toast.hidden = false;
		message.toggleAttribute('data-marked', target !== null && !book.temporary(target));
		message.textContent = text;
		timeout = setTimeout(() => {
			if (!toast.contains(doc.activeElement)) hide();
		}, 6500);
	};
	toast.addEventListener('focusout', hide);
	undo.addEventListener('click', async () => {
		if (!undoTarget) return;
		const target = undoTarget;
		const removed = review ? await review.remove(target, null) : book.remove(target);
		if (target === undoTarget) tell(removed ? '표시를 취소했습니다.' : deleteFailed);
	});

	const panel = element(doc, 'dialog', 'ph-mark-panel');
	const title = element(doc, 'h2', '');
	title.id = 'ph-mark-title';
	panel.setAttribute('aria-labelledby', title.id);
	const issue = element(doc, 'p', 'ph-mark-issue');
	issue.setAttribute('role', 'alert');
	const body = element(doc, 'div', 'ph-mark-body');
	const actions = element(doc, 'div', 'ph-mark-actions');
	panel.append(title, issue, body, actions);
	nav.append(panel);
	// 목록과 편집은 본문 안에 조작부가 있다. 삭제 확인에서는 넘친 글을 키보드로 내려 읽을 때만 본문을 탭 순서에 넣는다.
	const measure = () => {
		if (body.querySelector('.ph-mark-warning') && body.scrollHeight > body.clientHeight) body.tabIndex = 0;
		else body.removeAttribute('tabindex');
	};
	const view = doc.defaultView;
	const watch = view && 'ResizeObserver' in view ? new view.ResizeObserver(measure) : null;
	watch?.observe(body);
	const close = () => panel.close();
	const show = (heading: string, focus: HTMLElement) => {
		title.textContent = heading;
		issue.textContent = '';
		hide();
		if (!panel.open) panel.showModal();
		measure();
		focus.focus({ preventScroll: true });
	};
	const draft = new Map<string, string>();
	let listing = false;
	let busy = false;
	let cancel = close;
	panel.addEventListener('cancel', (event) => {
		event.preventDefault();
		if (!busy) cancel();
	});

	const list = element(doc, 'ol', 'ph-mark-list');
	const exportButton = button(doc, '', '내보내기');
	exportButton.addEventListener('click', () => download(doc, book));
	const done = button(doc, '', '닫기');
	done.addEventListener('click', close);

	const showList = () => {
		listing = true;
		cancel = close;
		actions.replaceChildren(exportButton, done);
		body.replaceChildren(list);
		show('표시 기록', done);
		drawList();
	};

	const edit = (target: Mark, saved: boolean, back: boolean, restore?: () => void) => {
		if (saved && review?.record(target)) {
			if (back) drawList();
			else restore?.();
			return;
		}
		listing = false;
		const key = saved ? target.id : target.run + '/' + target.target.at;
		const area = element(doc, 'textarea', '');
		area.setAttribute('aria-label', '개인 메모');
		area.rows = 4;
		area.autocomplete = 'off';
		area.spellcheck = false;
		area.value = draft.get(key) ?? target.memo;
		const help = element(doc, 'p', 'ph-mark-meta', '이 브라우저에서만 볼 수 있습니다.');
		const leave = button(doc, '', '취소');
		const save = button(doc, 'ph-mark-save', '저장');
		save.setAttribute('aria-keyshortcuts', 'Control+Enter Meta+Enter');
		save.title = '저장 (Ctrl 또는 ⌘ + Enter)';
		const update = () => {
			save.disabled = area.value === target.memo || (!target.memo && !area.value.trim());
			save.textContent = target.memo && !area.value.trim() ? '메모 삭제' : '저장';
		};
		const finish = back ? showList : () => {
			close();
			restore?.();
		};
		cancel = () => {
			if (area.value !== target.memo) draft.set(key, area.value);
			else draft.delete(key);
			finish();
		};
		const submit = async () => {
			if (save.disabled || busy) return;
			const next = { ...target, memo: area.value.trim() ? area.value : '' };
			busy = leave.disabled = save.disabled = area.readOnly = true;
			const stored = saved && review ? await review.edit(target, next.memo) : book.save(next, saved ? target : undefined);
			busy = leave.disabled = area.readOnly = false;
			if (!stored) {
				update();
				const reason = review?.record(target)?.label ?? '다른 창에서 표시를 바꾸거나 반영 중일 수 있습니다.';
				issue.textContent = '저장하지 못했습니다. ' + reason + ' 쓴 글을 복사한 뒤 기록을 다시 여세요.';
				return;
			}
			draft.delete(key);
			recent.set(stored.run, stored.id);
			finish();
			const result = book.temporary(stored)
				? (stored.id !== target.id ? '기존 글은 그대로 남습니다. ' : '') + temporaryText
				: next.memo ? '개인 메모를 저장했습니다.' : '메모를 지웠습니다.';
			if (back) issue.textContent = result;
			else tell(result);
		};
		leave.addEventListener('click', cancel);
		save.addEventListener('click', submit);
		area.addEventListener('input', update);
		area.addEventListener('keydown', (event) => {
			if (event.isComposing || event.keyCode === 229) {
				if (event.key === 'Escape') event.preventDefault();
				return;
			}
			if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
				event.preventDefault();
				if (!event.repeat) submit();
			}
		});
		body.replaceChildren(element(doc, 'p', '', where(target.target) + ' · ' + clockText(target.elapsedMs)), area, help);
		actions.replaceChildren(leave, save);
		update();
		show('개인 메모', area);
		if (book.unreadable() || book.temporary(target)) issue.textContent = temporaryText;
		area.setSelectionRange(area.value.length, area.value.length);
	};

	const confirmRemove = (target: Mark) => {
		const record = review?.record(target) ?? null;
		if (record && !('warning' in record)) return drawList();
		listing = false;
		cancel = showList;
		const leave = button(doc, '', '취소');
		const remove = button(doc, 'ph-mark-delete', record ? '이 기기에서 삭제' : '삭제');
		leave.addEventListener('click', showList);
		remove.addEventListener('click', async () => {
			busy = leave.disabled = remove.disabled = true;
			const removed = review ? await review.remove(target, record) : book.remove(target);
			busy = false;
			if (removed) draft.delete(target.id);
			showList();
			if (!removed) issue.textContent = record
				? '지우지 못했습니다. 반영이나 답변 확인이 끝난 뒤 브라우저의 잠금 권한과 기록을 확인하세요.' : deleteFailed;
		});
		const description = record ? record.warning : where(target.target) + '의 표시와 메모를 지웁니다.';
		const warning = element(doc, 'p', 'ph-mark-warning', description + ' 되돌릴 수 없습니다.');
		if (record) {
			body.replaceChildren(
				element(doc, 'p', 'ph-mark-meta', where(target.target) + ' · ' + record.label),
				warning,
				element(doc, 'p', 'ph-mark-memo', target.memo)
			);
		} else body.replaceChildren(warning);
		body.scrollTop = 0;
		actions.replaceChildren(leave, remove);
		show('표시 삭제', leave);
	};

	const drawList = () => {
		const marks = book.list();
		exportButton.disabled = !marks.length;
		const focus = doc.activeElement;
		const index = Array.from(list.querySelectorAll('button')).findIndex((item) => item === focus);
		list.replaceChildren();
		if (!marks.length) list.append(element(doc, 'li', '', '아직 표시한 장면이 없습니다.'));
		for (const item of marks) {
			const row = element(doc, 'li', '');
			const other = markedAt(deck, book.scope, item) === null;
			const label = (other ? '다른 판 · ' : '') + where(item.target);
			const text = element(doc, 'div', 'ph-mark-text');
			const info = element(doc, 'p', 'ph-mark-meta ph-mark-context');
			info.append(
				element(doc, 'span', '', clockText(item.elapsedMs)),
				element(doc, 'span', '', when.format(item.createdAt)),
				element(doc, 'span', '', '구간 ' + item.target.segmentId)
			);
			if (item.from) info.append(element(doc, 'span', '', where(item.from) + '에서 전환'));
			text.append(element(doc, 'strong', '', label), info);
			if (item.memo) text.append(element(doc, 'p', 'ph-mark-memo', item.memo));
			if (book.temporary(item)) text.append(element(doc, 'p', 'ph-mark-issue', '이 창에만 보관 중'));
			row.append(text);
			const record = review?.record(item);
			if (record) text.append(element(doc, 'p', 'ph-mark-meta', record.label));
			else {
				const write = button(doc, '', item.memo ? '편집' : '메모');
				write.setAttribute('aria-label', label + ' 메모 ' + (item.memo ? '편집' : '추가'));
				write.addEventListener('click', () => edit(item, true, true));
				row.append(write);
			}
			if (!record || 'warning' in record) {
				const remove = button(doc, '', '삭제');
				remove.setAttribute('aria-label', label + ' 표시 삭제');
				remove.addEventListener('click', () => confirmRemove(item));
				row.append(remove);
			}
			list.append(row);
		}
		if (book.unreadable()) issue.textContent = '브라우저에 저장한 기록을 읽지 못했습니다.';
		if (index >= 0) (list.querySelectorAll('button')[index] ?? done).focus({ preventScroll: true });
	};

	const availability = () => {
		mark.disabled = memo.disabled = !place;
		history.disabled = !place && !hasEntries && !book.unreadable();
	};
	const refresh = () => {
		const marks = book.list();
		const positions = new Set(marks.map((item) => markedAt(deck, book.scope, item)));
		stops.forEach((stop, at) => {
			stop.toggleAttribute('data-marked', positions.has(at));
			if (positions.has(at)) stop.setAttribute('aria-description', '표시한 장면');
			else stop.removeAttribute('aria-description');
		});
		hasEntries = marks.length > 0;
		total.textContent = `기록 ${marks.length}개`;
		// 표시한 것이 없으면 수를 화면에 적지 않는다
		count.textContent = hasEntries ? String(marks.length) : '';
		count.hidden = !hasEntries;
		availability();
		const limited = book.unreadable() || marks.some(book.temporary);
		history.toggleAttribute('data-limited', limited);
		history.dataset.tip = limited ? temporaryText : '표시 기록과 개인 메모';
		if (listing && panel.open) drawList();
	};
	const unsubscribe = book.subscribe(refresh);
	const unwatch = review?.watch(() => { if (listing && panel.open) drawList(); });
	refresh();

	const add = () => {
		if (!place) return;
		const current = stamp(place);
		const target = book.save(newMark(book.scope, current.place, current.elapsedMs));
		if (!target) return;
		recent.set(target.run, target.id);
		tell(book.temporary(target) ? temporaryText : where(target.target) + ' 표시함', target);
	};
	const write = () => {
		if (!place) return;
		const current = stamp(place);
		const { run, target } = current.place;
		const id = recent.get(run);
		const previous = book.list().find((item) =>
			item.id === id && item.run === run && item.target.at === target.at && !review?.record(item));
		edit(previous ?? newMark(book.scope, current.place, current.elapsedMs), !!previous, false);
	};
	// 포인터로 표시해도 원래 초점과 그다음 스페이스의 동작을 지킨다.
	mark.addEventListener('mousedown', (event) => event.preventDefault());
	mark.addEventListener('click', add);
	memo.addEventListener('click', write);
	history.addEventListener('click', showList);
	return {
		tools, add, write, edit: (item: Mark, restore: () => void) => edit(item, true, false, restore),
		draw(next: Place) {
			place = next;
			availability();
		},
		stop() {
			hide();
			watch?.disconnect();
			unsubscribe();
			unwatch?.();
			book.close();
			panel.remove();
			tools.remove();
			toast.remove();
		}
	};
}
