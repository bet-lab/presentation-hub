// 발표 화면에서 요청을 적는 칸. 글과 번호로 고른 자리를 가진다. 보내고 닫는 일은 부르는 쪽(request-desk.client.ts)이 한다.
import { marksIn, nextNumber, markName, samePlace, type PickedPlace } from './request-marks.client.ts';
import type { DraftJson, RequestMarkJson, SpotJson } from './slide-request.wire.ts';

export type RequestBox = {
	readonly element: HTMLElement;
	/** 이 요청이 가리키는 슬라이드. 아직 연 적이 없으면 null 이다 */
	spot(): SpotJson | null;
	/** 적던 것. 글을 적지 않았으면 null 이다 */
	draft(): DraftJson | null;
	/** 적던 것을 바꾼다. problem 은 앞서 남기지 못한 까닭이다 */
	load(draft: DraftJson, problem?: string | null): void;
	/** 글의 커서 자리에 번호를 넣고 그 번호에 자리를 잇는다. 글에 있는 물체를 다시 고르면 같은 번호를 넣는다 */
	insert(place: PickedPlace): void;
	/** 글에 번호가 있는 자리들 */
	marks(): RequestMarkJson[];
	/** 칸을 보이거나 숨긴다. 보일 때 focus 면 글 칸에 초점을 준다 */
	show(on: boolean, focus?: boolean): void;
	/** 가리키는 슬라이드가 지금 그림에 없으면 그리로 가는 단추를 보인다 */
	away(on: boolean): void;
	close(): void;
};

/** 칸을 닫힌 채로 만든다. edited 는 글이 바뀔 때마다 부른다 */
export function createRequestBox(doc: Document, o: {
	send(): void;
	cancel(): void;
	/** Esc 를 눌렀다 */
	leave(): void;
	/** 요청이 가리키는 슬라이드로 간다 */
	back(): void;
	edited(): void;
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
	const back = button('그 슬라이드로', o.back);
	head.append(name, back);
	const field = make('textarea', '');
	field.rows = 3;
	field.placeholder = '바라는 결과를 적습니다. 그림을 누르거나 끌면 번호가 붙습니다';
	field.setAttribute('aria-label', '요청 내용');
	const problem = make('p', 'ph-request-problem');
	problem.setAttribute('role', 'alert');
	const send = make('button', 'ph-request-send', '남기기');
	const actions = make('div', 'ph-request-actions');
	actions.append(button('취소', o.cancel), send);
	box.append(head, field, problem, actions);

	let spot: SpotJson | null = null;
	/** 글에서 지운 번호의 자리도 남긴다. 되돌리면 다시 보인다 */
	let marks: readonly RequestMarkJson[] = [];
	let composing = false;

	/** 글의 커서 자리에 넣는다. 브라우저의 되돌리기에 들도록 입력한 것처럼 넣고, 그러지 못하면 글을 바꾼다 */
	const type = (text: string): void => {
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
		if (typeof doc.execCommand === 'function' && doc.execCommand('insertText', false, written)) return;
		field.setRangeText(written, field.selectionEnd, field.selectionEnd, 'end');
		o.edited();
	};

	// 이름 줄을 끌면 칸이 따라간다. 칸이 가린 곳도 고를 수 있게 한다
	let moved = { x: 0, y: 0 };
	/** 끌기를 시작한 자리와, 옮기지 않았을 때 칸이 놓이는 자리 */
	let grip: { readonly x: number; readonly y: number; readonly home: DOMRect } | null = null;
	const put = (x: number, y: number): void => {
		moved = { x, y };
		box.style.translate = x === 0 && y === 0 ? '' : `${x}px ${y}px`;
	};
	const gripped = (event: PointerEvent): void => {
		if (event.button !== 0 || !event.isPrimary || event.target === back) return;
		const { x, y, width, height } = box.getBoundingClientRect();
		grip = { x: event.clientX - moved.x, y: event.clientY - moved.y, home: new DOMRect(x - moved.x, y - moved.y, width, height) };
	};
	const dragged = (event: PointerEvent): void => {
		const view = doc.defaultView;
		if (grip === null || view === null || !event.isPrimary) return;
		const { x, y, home } = grip;
		// 화면 밖으로는 나가지 않는다
		put(Math.max(-home.x, Math.min(event.clientX - x, view.innerWidth - home.right)), Math.max(-home.y, Math.min(event.clientY - y, view.innerHeight - home.bottom)));
	};
	const dropped = (): void => { grip = null; };
	const resized = (): void => put(0, 0);

	const submitted = (event: Event): void => {
		event.preventDefault();
		o.send();
	};
	// 한글을 조합하는 중의 Esc 와 Enter 는 입력기의 것이다
	const escaped = (event: KeyboardEvent): void => {
		if (box.hidden || event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
		event.preventDefault();
		o.leave();
	};
	const entered = (event: KeyboardEvent): void => {
		if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey) || event.isComposing) return;
		event.preventDefault();
		if (!event.repeat) o.send();
	};
	const keepFocus = (event: MouseEvent): void => event.preventDefault();
	const started = (): void => { composing = true; };
	const ended = (): void => { composing = false; };
	box.addEventListener('submit', submitted);
	box.addEventListener('keydown', entered);
	field.addEventListener('input', o.edited);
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
			return spot === null || text === '' ? null : { spot, text, marks: marksIn(text, marks) };
		},
		load: (draft, reason = null) => {
			({ spot, marks } = draft);
			field.value = draft.text;
			name.textContent = `${draft.spot.slide}번 슬라이드에 요청`;
			problem.textContent = reason;
		},
		insert: (place) => {
			const known = marksIn(field.value, marks).find((mark) => samePlace(mark, place));
			const n = known?.n ?? nextNumber(field.value);
			if (n === null) {
				problem.textContent = '번호는 20개까지 붙일 수 있습니다.';
				return;
			}
			if (known === undefined) marks = [...marks.filter((mark) => mark.n !== n), { n, ...place }];
			type(markName(n));
		},
		marks: () => marksIn(field.value, marks),
		show: (on, focus = true) => {
			// 숨은 칸에 초점이 남으면 다음 키가 덱을 넘기지 않는다
			if (!on && doc.activeElement instanceof HTMLElement && box.contains(doc.activeElement)) doc.activeElement.blur();
			box.hidden = !on;
			if (on && focus) field.focus({ preventScroll: true });
		},
		away: (on) => { back.hidden = !on; },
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
