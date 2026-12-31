// 발표 화면에서 요청을 적는 칸. 글과 번호로 고른 자리를 가진다. 보내고 닫는 일은 부르는 쪽(request-desk.client.ts)이 한다.
import {
	markName, marksIn, nextNumber, placeCaption, removeMarkText, samePlace,
	type MarkOrigin, type PickedChoice, type PickedPlace
} from './request-marks.client.ts';
import type { DraftJson, RequestMarkJson, SpotJson } from './slide-request.wire.ts';

/** 번호 하나의 화면 메타. 저장 JSON(RequestMarkJson)에는 싣지 않는다 */
export type MarkMeta = {
	readonly origin: MarkOrigin;
	readonly candidates: readonly PickedPlace[];
	readonly near?: boolean;
};

/** 다른 장에 남아 있는 보류 초안의 안내 */
export type ParkedInfo = { readonly slide: number; readonly label: string };
/** 저장 불가(읽기 전용)·저장 보류·저장 전 사본 진입 표기 */
export type AccessNotice = { readonly kind: 'readonly' | 'held' | 'copy'; readonly message: string };

/** 결과를 모른 채 다시 보내면 같은 요청이 둘 생길 수 있다. */
export const UNCERTAIN = '저장 결과를 확인할 수 없습니다. 다시 남기기 전에 허브의 ‘요청’ 화면을 확인해 주세요.';

export type RequestBox = {
	readonly element: HTMLElement;
	/** 이 요청이 가리키는 슬라이드. 아직 연 적이 없으면 null 이다 */
	spot(): SpotJson | null;
	/** 적던 것. 글을 적지 않았으면 null 이다 */
	draft(): DraftJson | null;
	/** 지금 글에 들어 있는 번호별 화면 메타 */
	meta(): ReadonlyMap<number, MarkMeta>;
	/** 적던 것을 바꾼다. problem 은 앞서 남기지 못한 까닭이다 */
	load(draft: DraftJson, problem?: string | null, meta?: ReadonlyMap<number, MarkMeta>): void;
	/** 글의 커서 자리에 번호를 넣고 그 번호에 자리를 잇는다. 글에 있는 물체를 다시 고르면 같은 번호를 넣는다 */
	insert(choice: PickedChoice): void;
	/** 글에 번호가 있는 자리들 */
	marks(): RequestMarkJson[];
	/** 지금 강조 중인 번호(없으면 null) */
	activeMark(): number | null;
	/** 칸을 보이거나 숨긴다. 보일 때 compact 면 접힌 막대로 열고, focus 면 글 칸에 초점을 준다 */
	show(on: boolean, options?: { focus?: boolean; compact?: boolean }): void;
	/** 가리키는 슬라이드가 지금 그림에 없으면 그리로 가는 단추를 보인다 */
	away(on: boolean): void;
	/** 다른 장의 보류 초안 안내를 보인다 */
	parked(info: ParkedInfo | null): void;
	/** 읽기 전용·저장 보류·저장 전 사본 진입 안내를 보인다 */
	access(notice: AccessNotice | null): void;
	/** 권한 응답을 기다리는 전송이 있으면 중복 전송만 막는다 */
	waiting(on: boolean): void;
	/** 화면 가림 상태를 알린다. 가린 동안에는 선택 중단 안내를 보인다 */
	covered(color: 'black' | 'white' | null): void;
	/** 비동기 물체 찾기가 진행 중인지 알린다 */
	busy(on: boolean): void;
	/** 지금 문제 안내가 떠 있는지 */
	hasProblem(): boolean;
	/** 요청 탭 안에 놓였는지. 탭 안에서는 접거나 옮기지 않고, 닫는 일은 탭이 한다 */
	embed(on: boolean): void;
	/** 글을 적고 있는지. 글 칸에 초점이 있거나, 적은 글이 있거나, 가리킨 대상을 찾는 중이다 */
	writing(): boolean;
	/** 가리킨 대상을 찾고 있는지. 답이 오면 지금 칸에 번호가 들어간다 */
	pending(): boolean;
	/** 글 칸에 초점이 있는지 */
	focused(): boolean;
	focus(): void;
	/** 글 칸과 단추의 초점을 놓는다. 다음에 누른 키가 덱을 넘긴다 */
	rest(): void;
	close(): void;
};

/** 좁거나 터치 중심인 화면에서는 먼저 대상을 찍도록 접힌 막대로 연다 */
export function isCompactViewport(doc: Document): boolean {
	const view = doc.defaultView;
	if (view === null) return false;
	const coarse = typeof view.matchMedia === 'function' && view.matchMedia('(pointer: coarse)').matches;
	const narrow = view.innerWidth <= 820 || (view.innerWidth <= 960 && view.innerHeight <= 520);
	return coarse || narrow;
}

/** 칸을 닫힌 채로 만든다. 번호를 잠깐 강조할 때는 글이나 대상을 바꿀 때와 구별한다. */
export function createRequestBox(doc: Document, o: {
	/** 이전 발표 문서는 undefined, 이 덱에서 사라진 구간은 null이다. */
	picture(segment: string): string | null | undefined;
	send(): void;
	cancel(): void;
	/** Esc 를 눌렀다 */
	leave(): void;
	/** 요청이 가리키는 슬라이드로 간다 */
	back(): void;
	/** 다른 장의 보류 초안을 이어 쓴다 */
	resume(): void;
	/** 거절된 초안을 클립보드에 담는다 */
	copyDraft(): Promise<boolean>;
	/** 목록의 번호나 후보를 그림 위에 미리 보인다 */
	preview(place: PickedPlace | null, label?: string): void;
	/** 적는 칸이나 함께 옮겨지는 알림이 그림 위 표시를 가리는지 본다 */
	hidesMark(): boolean;
	highlighted(): void;
	edited(): void;
	/** 다른 글을 치고 있어 번호를 넣어도 초점을 가져오지 않는지 */
	quiet(): boolean;
	/** 글 칸이 초점을 받거나 잃었다 */
	turned(): void;
	/** 남긴 요청의 목록을 연다 */
	list(): void;
}): RequestBox {
	const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = ''): HTMLElementTagNameMap[K] => {
		const element = doc.createElement(tag);
		if (className !== '') element.className = className;
		element.textContent = text;
		return element;
	};
	const button = (text: string, press: () => void, className = ''): HTMLButtonElement => {
		const element = make('button', className, text);
		element.type = 'button';
		element.addEventListener('click', press);
		return element;
	};
	const box = make('form', 'ph-request');
	box.hidden = true;
	const head = make('div', 'ph-request-head');
	const name = make('p', 'ph-request-name');
	const headActions = make('div', 'ph-request-head-actions');
	// back 은 .ph-request-head 안의 첫 번째 button 자리를 지킨다
	const back = button('그 슬라이드로', o.back, 'ph-request-back');
	back.hidden = true;
	// 그림이나 글의 위치는 바꾸지 않고 요청 칸만 반대편에 고정한다.
	const move = button('옮기기', () => {
		dropped();
		manuallyPlaced = true;
		put(0, 0);
		box.toggleAttribute('data-opposite');
	}, 'ph-request-move');
	move.dataset.requestAct = 'move';
	move.title = '요청 칸을 반대편으로 옮기기';
	move.setAttribute('aria-label', move.title);
	const toggle = button('접기', () => {
		setCollapsed(!collapsed, true);
		const view = doc.defaultView;
		if (collapsed || manuallyPlaced || !view || view.innerWidth > view.innerHeight || !isCompactViewport(doc)) return;
		if (!o.hidesMark()) return;
		// 펼친 크기로 양쪽을 재고, 반대편에서 모든 표시와 번호가 보일 때만 옮긴다.
		box.toggleAttribute('data-opposite');
		if (o.hidesMark()) box.toggleAttribute('data-opposite');
	}, 'ph-request-toggle');
	toggle.dataset.requestAct = 'toggle';
	toggle.setAttribute('aria-expanded', 'true');
	const compactCancel = button('취소', o.cancel, 'ph-request-close');
	compactCancel.dataset.requestAct = 'cancel';
	compactCancel.hidden = true;
	const list = button('목록', o.list, 'ph-request-open-list');
	list.dataset.requestAct = 'list';
	list.title = '남긴 요청 보기';
	list.setAttribute('aria-label', '목록: 남긴 요청 보기');
	headActions.append(back, list, move, toggle, compactCancel);
	head.append(name, headActions);

	const parkedBar = make('div', 'ph-request-parked');
	parkedBar.hidden = true;
	const parkedText = make('p', 'ph-request-parked-text');
	const resumeBtn = button('', o.resume, 'ph-request-resume');
	resumeBtn.dataset.draftAct = 'resume';
	parkedBar.append(parkedText, resumeBtn);

	const accessBar = make('div', 'ph-request-access');
	accessBar.setAttribute('role', 'status');
	accessBar.hidden = true;
	const accessText = make('p', 'ph-request-access-text');
	const accessCopyState = make('span', 'ph-request-copy-state');
	accessCopyState.setAttribute('role', 'status');
	const accessCopyBtn = button('글 복사', () => {
		void o.copyDraft().then((ok) => {
			accessCopyState.textContent = ok ? '복사했습니다' : '복사하지 못했습니다';
		});
	}, 'ph-request-copy-draft');
	accessCopyBtn.dataset.accessAct = 'copy';
	const accessOps = make('div', 'ph-request-access-ops');
	accessOps.append(accessCopyBtn, accessCopyState);
	accessBar.append(accessText, accessOps);

	const coverBar = make('p', 'ph-request-cover');
	coverBar.setAttribute('role', 'status');
	coverBar.hidden = true;

	const reselectBar = make('div', 'ph-request-reselect');
	reselectBar.setAttribute('role', 'status');
	reselectBar.hidden = true;
	const reselectText = make('p', 'ph-request-reselect-text');
	const stopReselectBtn = button('그만두기', () => {
		reselecting = null;
		renderState();
	});
	stopReselectBtn.dataset.markAct = 'stop-reselect';
	reselectBar.append(reselectText, stopReselectBtn);

	const hint = make('p', 'ph-request-hint', '대상을 누르거나 영역을 드래그하면 번호가 붙습니다.');
	hint.hidden = true;

	const pendingBar = make('p', 'ph-request-pending', '대상을 찾는 중…');
	pendingBar.setAttribute('role', 'status');
	pendingBar.hidden = true;

	const markList = make('ul', 'ph-request-marks');
	markList.hidden = true;

	const body = make('div', 'ph-request-body');
	const field = make('textarea', '');
	field.rows = 2;
	field.placeholder = '번호 없이 적으면 슬라이드 전체에 남습니다.';
	field.setAttribute('aria-label', '요청 내용');
	const problem = make('p', 'ph-request-problem');
	problem.setAttribute('role', 'alert');
	const problemBar = make('div', 'ph-request-problem-bar');
	problemBar.hidden = true;
	const copyState = make('span', 'ph-request-copy-state');
	copyState.setAttribute('role', 'status');
	const copyDraftBtn = button('글 복사', () => {
		void o.copyDraft().then((ok) => {
			copyState.textContent = ok ? '복사했습니다' : '복사하지 못했습니다';
		});
	}, 'ph-request-copy-draft');
	copyDraftBtn.dataset.problemAct = 'copy';
	problemBar.append(copyDraftBtn, copyState);
	const send = make('button', 'ph-request-send', '남기기');
	const actions = make('div', 'ph-request-actions');
	actions.append(button('취소', o.cancel), send);
	body.append(field, problem, problemBar, actions);
	box.append(head, parkedBar, accessBar, coverBar, reselectBar, hint, pendingBar, markList, body);

	let spot: SpotJson | null = null;
	/** 글에서 지운 번호의 자리도 남긴다. 되돌리면 다시 보인다 */
	let marks: readonly RequestMarkJson[] = [];
	/** 번호를 글에서 지웠다가 되살려도 처음 고른 그림은 그대로다. */
	let pictures: Record<string, string> = {};
	let picture: string | null | undefined;
	let uncertain = false;
	let issue: string | null = null;
	let full = false;
	/** 확인 값이 없는 옛 초안도 새 문서의 그림으로 바꿔 달지 않는다. */
	const current = ({ n }: RequestMarkJson) => pictures[n] === picture;
	/** 새로 가리킨 하나만 이 문서의 그림으로 바꾼다. */
	const choose = (n: number, place: PickedPlace): void => {
		marks = [...marks.filter((mark) => mark.n !== n), { n, ...place }];
		if (picture) pictures[n] = picture;
		else delete pictures[n];
	};
	const metas = new Map<number, MarkMeta>();
	let composing = false;
	let collapsed = false;
	let isAway = false;
	let coverColor: 'black' | 'white' | null = null;
	let isPending = false;
	let reselecting: number | null = null;
	let highlighted: number | null = null;
	let parkedKey = '';
	let accessNotice: AccessNotice | null = null;
	let waiting = false;
	let embedded = false;

	const metaOf = (mark: RequestMarkJson): MarkMeta =>
		metas.get(mark.n) ?? { origin: mark.object ? 'object' : 'fallback', candidates: mark.object ? [{ region: mark.region, object: mark.object }] : [] };

	const syncProblemBar = (): void => {
		const has = (problem.textContent ?? '').trim() !== '';
		problemBar.hidden = !has || field.value.trim() === '';
		if (!has) copyState.textContent = '';
	};
	/** 새 그림에서 고르지 않은 번호가 하나라도 남으면 권한을 다시 받아도 전송하지 않는다. */
	const syncAccessBar = (): void => {
		accessBar.hidden = accessNotice === null;
		if (accessNotice !== null) {
			accessBar.dataset.kind = accessNotice.kind;
			accessText.textContent = accessNotice.message;
		} else {
			delete accessBar.dataset.kind;
			accessCopyState.textContent = '';
		}
		const readonly = accessNotice?.kind === 'readonly';
		send.disabled = readonly || waiting || !marksIn(field.value, marks).every(current);
		send.title = readonly ? '읽기 전용이라 저장할 수 없습니다' : '';
	};

	/** 포인터와 초점은 번호만 강조한다. 삭제하거나 다른 후보를 골랐을 때만 편집으로 알린다. */
	const renderMarks = (): void => {
		const active = marksIn(field.value, marks);
		if (reselecting !== null && !active.some((m) => m.n === reselecting)) reselecting = null;
		if (highlighted !== null && !active.some((m) => m.n === highlighted)) {
			highlighted = null;
			o.preview(null);
		}
		markList.replaceChildren();
		const shown = collapsed ? active.slice(-1) : active;
		markList.hidden = shown.length === 0;
		for (const mark of shown) {
			const meta = metaOf(mark);
			const caption = placeCaption(mark, meta.origin);
			const item = make('li', 'ph-request-mark');
			item.dataset.n = String(mark.n);
			item.dataset.origin = meta.origin;
			if (reselecting === mark.n) item.dataset.reselecting = '';
			const row = make('div', 'ph-request-mark-row');
			const pick = make('button', 'ph-request-mark-pick');
			pick.type = 'button';
			pick.disabled = !current(mark);
			pick.append(make('span', 'ph-request-mark-badge', markName(mark.n)), make('span', 'ph-request-mark-label', caption));
			if (collapsed && active.length > 1) pick.append(make('span', 'ph-request-mark-count', `외 ${active.length - 1}개`));
			/** 이 줄의 번호를 그림에서도 강조한다. */
			const showMark = (): void => {
				if (!current(mark)) return;
				highlighted = mark.n;
				o.highlighted();
				o.preview(mark, caption);
			};
			/** 이미 다른 번호가 강조됐다면 새 강조를 지우지 않는다. */
			const clearMark = (): void => {
				if (highlighted !== mark.n) return;
				highlighted = null;
				o.highlighted();
				o.preview(null);
			};
			pick.addEventListener('pointerenter', showMark);
			pick.addEventListener('pointerleave', clearMark);
			pick.addEventListener('focus', showMark);
			pick.addEventListener('blur', clearMark);
			pick.addEventListener('click', showMark);
			const ops = make('div', 'ph-request-mark-ops');
			const reselect = button('다시 고르기', () => {
				if (coverColor !== null) return;
				reselecting = mark.n;
				if (isCompactViewport(doc)) setCollapsed(true, false);
				renderState();
			}, 'ph-request-mark-action');
			reselect.dataset.markAct = 'reselect';
			reselect.setAttribute('aria-label', `${markName(mark.n)} 다시 고르기`);
			reselect.disabled = coverColor !== null || isAway;
			const remove = button('삭제', () => {
				field.value = removeMarkText(field.value, mark.n);
				if (reselecting === mark.n) reselecting = null;
				if (highlighted === mark.n) {
					highlighted = null;
					o.preview(null);
				}
				renderState();
				o.edited();
			}, 'ph-request-mark-action');
			remove.dataset.markAct = 'remove';
			remove.setAttribute('aria-label', `${markName(mark.n)} 삭제`);
			ops.append(reselect, remove);
			row.append(pick, ops);
			item.append(row);

			if (current(mark) && meta.candidates.length > 1) {
				const candWrap = make('div', 'ph-request-candidates');
				candWrap.append(make('span', 'ph-request-candidates-label', meta.near ? '가까운 대상' : '겹친 대상'));
				const candGroup = make('div', 'ph-request-candidates-list');
				meta.candidates.forEach((cand, index) => {
					const label = placeCaption(cand, 'object');
					const btn = button(label, () => {
						if (samePlace(mark, cand)) return showMark();
						choose(mark.n, cand);
						highlighted = mark.n;
						o.preview(cand, label);
						renderState();
						o.edited();
					}, 'ph-request-candidate');
					btn.dataset.candidateIndex = String(index);
					btn.setAttribute('aria-pressed', String(samePlace(mark, cand)));
					btn.addEventListener('pointerenter', () => o.preview(cand, label));
					btn.addEventListener('pointerleave', () => o.preview(null));
					btn.addEventListener('focus', () => o.preview(cand, label));
					btn.addEventListener('blur', () => o.preview(null));
					candGroup.append(btn);
				});
				candWrap.append(candGroup);
				item.append(candWrap);
			}
			markList.append(item);
		}
	};

	/** 새로 열린 발표에서 다시 골라야 할 번호만 알린다. 글과 원래 표시는 초안에 남긴다. */
	const renderState = (): void => {
		renderMarks();
		const active = marksIn(field.value, marks);
		const stale = active.filter((mark) => !current(mark)).map(({ n }) => markName(n));
		if (full && nextNumber(field.value) !== null) full = false;
		const guide = stale.length ? `이전 그림의 ${stale.join(' ')} 표시를 ‘다시 고르기’로 지금 그림에서 다시 가리켜 주세요.`
			: full ? '번호는 20개까지 붙일 수 있습니다.' : issue;
		problem.textContent = [uncertain && UNCERTAIN, guide].filter(Boolean).join(' ');
		box.toggleAttribute('data-summary', collapsed && active.length > 0 && reselecting === null && !isAway);
		reselectBar.hidden = reselecting === null;
		if (reselecting !== null) {
			reselectText.textContent = `${markName(reselecting)} 다시 고를 곳을 누르거나 드래그하세요.`;
		}
		coverBar.hidden = coverColor === null;
		if (coverColor !== null) {
			const label = coverColor === 'black' ? '검은 화면 가림(B)' : '흰 화면 가림(W)';
			coverBar.textContent = `${label} 중에는 대상을 가리킬 수 없습니다. 가림을 보호하며, 가림을 풀면 다시 가리킬 수 있습니다.`;
		}
		pendingBar.hidden = !isPending;
		hint.hidden = active.length > 0 || coverColor !== null || isAway || reselecting !== null || isPending;
		syncProblemBar();
		syncAccessBar();
	};

	const setCollapsed = (next: boolean, focusField: boolean): void => {
		collapsed = next;
		box.toggleAttribute('data-collapsed', next);
		body.hidden = next;
		compactCancel.hidden = !next;
		toggle.textContent = next ? '글 쓰기' : '접기';
		toggle.setAttribute('aria-expanded', String(!next));
		if (next) {
			if (doc.activeElement === field) field.blur();
		} else if (!box.hidden && focusField) {
			field.focus({ preventScroll: true });
		}
		renderState();
	};

	/** 글의 커서 자리에 넣는다. 브라우저의 되돌리기에 들도록 입력한 것처럼 넣고, 그러지 못하면 글을 바꾼다 */
	const type = (text: string): void => {
		if (collapsed || o.quiet()) {
			const before = field.value.at(-1);
			const written = (before === undefined || /[\s(['"‘“]/u.test(before) ? '' : ' ') + text;
			field.value += written;
			renderState();
			o.edited();
			return;
		}
		field.focus({ preventScroll: true });
		// 한글을 조합하는 중에 넣으면 조합하던 글자가 사라진다. 초점을 옮겼다 오면 그 글자로 끝난다
		if (composing) {
			field.blur();
			field.focus({ preventScroll: true });
		}
		// 고른 글이 있어도 지우지 않고 그 뒤에 넣는다
		field.setSelectionRange(field.selectionEnd, field.selectionEnd);
		const before = field.value.slice(0, field.selectionEnd).at(-1);
		const written = (before === undefined || /[\s(['"‘“]/u.test(before) ? '' : ' ') + text;
		// 되돌리기를 지키며 글 칸에 넣는 다른 길이 없다
		if (typeof doc.execCommand === 'function' && doc.execCommand('insertText', false, written)) {
			renderState();
			return;
		}
		field.setRangeText(written, field.selectionEnd, field.selectionEnd, 'end');
		renderState();
		o.edited();
	};

	// 이름 줄을 끌면 칸이 따라간다. 칸이 가린 곳도 고를 수 있게 한다
	let manuallyPlaced = false;
	let moved = { x: 0, y: 0 };
	/** 끌기를 시작한 자리와, 옮기지 않았을 때 칸이 놓이는 자리 */
	let grip: { readonly x: number; readonly y: number; readonly home: DOMRect } | null = null;
	const put = (x: number, y: number): void => {
		moved = { x, y };
		box.style.translate = x === 0 && y === 0 ? '' : `${x}px ${y}px`;
	};
	const gripped = (event: PointerEvent): void => {
		if (embedded || event.button !== 0 || !event.isPrimary || (event.target instanceof Element && event.target.closest('button') !== null)) return;
		const { x, y, width, height } = box.getBoundingClientRect();
		grip = { x: event.clientX - moved.x, y: event.clientY - moved.y, home: new DOMRect(x - moved.x, y - moved.y, width, height) };
	};
	const dragged = (event: PointerEvent): void => {
		const view = doc.defaultView;
		if (grip === null || view === null || !event.isPrimary) return;
		const { x, y, home } = grip;
		// 화면 밖으로는 나가지 않는다
		put(Math.max(-home.x, Math.min(event.clientX - x, view.innerWidth - home.right)), Math.max(-home.y, Math.min(event.clientY - y, view.innerHeight - home.bottom)));
		if (moved.x !== 0 || moved.y !== 0) manuallyPlaced = true;
	};
	const dropped = (): void => { grip = null; };
	const resized = (): void => put(0, 0);

	/** 단추와 키보드 양쪽에서 같은 전송 제한을 적용한다. */
	const submitted = (event: Event): void => {
		event.preventDefault();
		if (send.disabled) return;
		o.send();
	};
	// 한글을 조합하는 중의 Esc 와 Enter 는 입력기의 것이다
	const escaped = (event: KeyboardEvent): void => {
		if (box.hidden || event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
		event.preventDefault();
		if (reselecting !== null) {
			reselecting = null;
			renderState();
			return;
		}
		o.leave();
	};
	/** 조합 중이거나 키를 길게 누른 동안에는 전송하지 않는다. */
	const entered = (event: KeyboardEvent): void => {
		if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.isComposing) return;
		event.preventDefault();
		if (!event.repeat && !send.disabled) o.send();
	};
	const keepFocus = (event: MouseEvent): void => {
		const action = event.target instanceof Element ? event.target.closest('button') : null;
		if (action === null || (action === move && doc.activeElement === field)) event.preventDefault();
	};
	const started = (): void => { composing = true; };
	const ended = (): void => { composing = false; };
	const onInput = (): void => {
		renderState();
		o.edited();
	};
	box.addEventListener('submit', submitted);
	box.addEventListener('keydown', entered);
	field.addEventListener('input', onInput);
	field.addEventListener('focus', o.turned);
	field.addEventListener('blur', o.turned);
	field.addEventListener('compositionstart', started);
	field.addEventListener('compositionend', ended);
	head.addEventListener('mousedown', keepFocus);
	head.addEventListener('pointerdown', gripped);
	doc.addEventListener('keydown', escaped);
	doc.addEventListener('pointermove', dragged);
	doc.addEventListener('pointerup', dropped);
	doc.addEventListener('pointercancel', dropped);
	doc.defaultView?.addEventListener('resize', resized);
	return {
		element: box,
		spot: () => spot,
		draft: () => {
			const text = field.value.trim();
			if (spot === null || text === '') return null;
			const active = marksIn(text, marks);
			const kept = active.filter(({ n }) => pictures[n]).map(({ n }) => [n, pictures[n]]);
			return { spot, text, marks: active, ...(uncertain && { uncertain: true }), ...(kept.length && { pictures: Object.fromEntries(kept) }) };
		},
		meta: () => {
			const out = new Map<number, MarkMeta>();
			for (const mark of marksIn(field.value, marks)) out.set(mark.n, metaOf(mark));
			return out;
		},
		load: (draft, reason = null, meta) => {
			({ spot, marks } = draft);
			pictures = { ...draft.pictures };
			picture = o.picture(spot.segment);
			metas.clear();
			if (meta !== undefined) for (const [n, one] of meta) metas.set(n, one);
			reselecting = null;
			highlighted = null;
			o.preview(null);
			field.value = draft.text;
			name.textContent = `${draft.spot.slide}번 슬라이드에 요청`;
			uncertain = draft.uncertain === true;
			issue = !uncertain && marks.every(current) ? reason : null;
			full = false;
			copyState.textContent = '';
			renderState();
		},
		insert: (choice) => {
			const { place, origin, candidates, near } = choice;
			if (reselecting !== null) {
				const n = reselecting;
				reselecting = null;
				choose(n, place);
				metas.set(n, { origin, candidates, near });
				if (!marksIn(field.value, marks).some((mark) => mark.n === n)) type(markName(n));
				else {
					renderState();
					o.edited();
				}
				return;
			}
			const known = marksIn(field.value, marks).find((mark) => current(mark) && samePlace(mark, place));
			const n = known?.n ?? nextNumber(field.value);
			if (n === null) {
				full = true;
				renderState();
				return;
			}
			if (known === undefined) {
				choose(n, place);
				metas.set(n, { origin, candidates, near });
			} else if (candidates.length > (metas.get(n)?.candidates.length ?? 0)) {
				metas.set(n, { origin, candidates, near });
			}
			type(markName(n));
		},
		marks: () => marksIn(field.value, marks).filter(current),
		activeMark: () => highlighted,
		show: (on, { focus = true, compact = false } = {}) => {
			// 숨은 칸에 초점이 남으면 다음 키가 덱을 넘기지 않는다
			if (!on && doc.activeElement instanceof HTMLElement && box.contains(doc.activeElement)) doc.activeElement.blur();
			if (!on) {
				if (!manuallyPlaced) box.removeAttribute('data-opposite');
				reselecting = null;
				highlighted = null;
				o.preview(null);
			}
			box.hidden = !on;
			if (on) {
				setCollapsed(compact, focus);
			}
		},
		away: (on) => {
			if (isAway === on) return;
			isAway = on;
			back.hidden = !on;
			if (on) reselecting = null;
			renderState();
		},
		parked: (info) => {
			const nextKey = info === null ? '' : `${info.slide}:${info.label}`;
			if (parkedKey === nextKey) return;
			parkedKey = nextKey;
			parkedBar.hidden = info === null;
			if (info !== null) {
				parkedText.textContent = `${info.slide}번 슬라이드 초안이 남아 있습니다.`;
				resumeBtn.textContent = info.label;
			}
		},
		access: (notice) => {
			if (accessNotice?.kind === notice?.kind && accessNotice?.message === notice?.message) return;
			accessNotice = notice;
			syncAccessBar();
		},
		waiting: (on) => {
			waiting = on;
			if (on) send.setAttribute('aria-busy', 'true');
			else send.removeAttribute('aria-busy');
			syncAccessBar();
		},
		covered: (color) => {
			if (coverColor === color) return;
			coverColor = color;
			if (color !== null) {
				reselecting = null;
				if (!box.hidden && collapsed) setCollapsed(false, false);
			}
			renderState();
		},
		busy: (on) => {
			if (isPending === on) return;
			isPending = on;
			renderState();
		},
		hasProblem: () => (problem.textContent ?? '').trim() !== '',
		embed: (on) => {
			embedded = on;
			box.toggleAttribute('data-embedded', on);
			if (!on) return;
			// 탭 안에는 접은 칸을 펼 단추가 없다
			if (collapsed) setCollapsed(false, false);
			manuallyPlaced = false;
			dropped();
			put(0, 0);
			box.removeAttribute('data-opposite');
		},
		writing: () => doc.activeElement === field || field.value.trim() !== '' || reselecting !== null || isPending,
		pending: () => isPending,
		focused: () => doc.activeElement === field,
		focus: () => field.focus({ preventScroll: true }),
		rest: () => { if (doc.activeElement instanceof HTMLElement && box.contains(doc.activeElement)) doc.activeElement.blur(); },
		close: () => {
			doc.removeEventListener('keydown', escaped);
			doc.removeEventListener('pointermove', dragged);
			doc.removeEventListener('pointerup', dropped);
			doc.removeEventListener('pointercancel', dropped);
			doc.defaultView?.removeEventListener('resize', resized);
			box.remove();
		}
	};
}
