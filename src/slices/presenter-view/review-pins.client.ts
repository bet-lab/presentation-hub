import type { RequestPin } from './mark-request.client.ts';
import { button, element } from './parts.client.ts';
import type { LookUp, Pick } from './review-objects.client.ts';

type Point = { x: number; y: number };
type Size = { w: number; h: number };
export type RequestPins = {
	markName(n: number): string;
	nextNumber(text: string): number | null;
	region(size: Size, start: Point, end?: Point): RequestPin['region'] | null;
	objects(size: Size, data: unknown, expected: { stop: number; progress: number; serial: number }): Pick[] | null;
	objectCaption(object: NonNullable<RequestPin['object']>): string;
};

/** 받은 정지 그림 위에만 표시한다. 본문은 건드리지 않고 그림에 고른 차례대로 번호를 붙인다. */
export function pinPicker(
	preview: HTMLElement, size: Size, pins: RequestPins, lookup: LookUp | undefined, busy: (waiting: boolean) => void
) {
	const doc = preview.ownerDocument;
	const surface = button(doc, 'ph-review-surface', '');
	surface.setAttribute('aria-label', '수정할 영역 표시');
	const help = element(doc, 'p', 'ph-mark-meta', lookup ? '대상을 누르거나 끌어 영역을 표시하세요.' : '그림을 누르거나 끌어 영역을 표시하세요.');
	help.append(element(doc, 'span', 'ph-review-key-help', ' 방향키로 위치를 옮기고 Enter로 찍을 수 있습니다.'));
	help.id = 'ph-review-pin-help';
	surface.setAttribute('aria-describedby', help.id);
	const summary = element(doc, 'span', '');
	summary.setAttribute('aria-live', 'polite');
	const undo = button(doc, '', '마지막 영역 취소');
	const choices = element(doc, 'div', 'ph-review-choices');
	const cancel = button(doc, '', '선택 취소');
	const captions = element(doc, 'ul', 'ph-review-pins');
	captions.setAttribute('aria-label', '선택한 물체');
	const list: RequestPin[] = [];
	const cursor = element(doc, 'span', 'ph-review-cursor');
	const pointer = { x: size.w / 2, y: size.h / 2 };
	let drag: { id: number; start: Point } | undefined;
	let looking: AbortController | undefined;
	let closed = false;
	const waiting = () => !!(drag || looking);
	const box = (region: RequestPin['region'], label: string, object = false) => {
		const node = element(doc, 'span', 'ph-review-region');
		node.style.left = 100 * region.x / size.w + '%';
		node.style.top = 100 * region.y / size.h + '%';
		node.style.width = 100 * region.w / size.w + '%';
		node.style.height = 100 * region.h / size.h + '%';
		if (object) {
			// 작은 점에는 위아래로, 키가 긴 대상에는 좌우로 번호를 떼어 둔다. 화면 가장자리 보정은 CSS에서 한다.
			const { x, y, w, h } = region;
			const below = size.h - y - h;
			node.dataset.label = Math.max(y, below) >= size.h / 3 ? (y > below ? 'top' : 'bottom')
				: x > size.w - x - w ? 'left' : 'right';
			node.style.setProperty('--ph-pin-x', 100 * x / size.w + 'cqw');
			node.style.setProperty('--ph-pin-y', 100 * y / size.h + 'cqh');
		}
		if (label) node.append(element(doc, 'span', '', label));
		return node;
	};
	const numbers = () => list.map(({ n }) => pins.markName(n)).join(' ');
	const paint = (notice?: string) => {
		surface.replaceChildren(cursor, ...list.map(({ region, n, object }) => box(region, pins.markName(n), !!object)));
		cursor.style.left = 100 * pointer.x / size.w + '%';
		cursor.style.top = 100 * pointer.y / size.h + '%';
		const kind = list.some((pin) => pin.object) || (!list.length && lookup) ? '대상' : '영역';
		const selected = '선택한 ' + kind + ' ' + (list.length ? numbers() : '없음');
		summary.textContent = notice ?? selected;
		undo.textContent = '마지막 ' + kind + ' 취소';
		undo.hidden = !list.length || !!looking;
		undo.disabled = closed || waiting();
		cancel.hidden = !looking;
		choices.hidden = !looking || !choices.childElementCount;
		captions.replaceChildren(...list.flatMap(({ n, object }) =>
			object ? [element(doc, 'li', '', pins.markName(n) + ' ' + pins.objectCaption(object))] : []));
		captions.hidden = !captions.childElementCount;
		busy(waiting());
	};
	/** Esc와 선택 취소는 고르는 중인 한 건만 걷는다. 이미 붙인 번호와 글은 남긴다. */
	const stop = () => {
		if (!waiting()) return false;
		drag = undefined;
		looking?.abort();
		looking = undefined;
		choices.replaceChildren();
		return true;
	};
	const cancelPick = () => {
		if (!stop()) return false;
		paint();
		surface.focus();
		return true;
	};
	const add = (pick: Pick | null) => {
		const n = pins.nextNumber(numbers());
		stop();
		if (n && pick) list.push({ n, ...pick });
		paint(n && !pick ? '그림에서 대상을 확인하지 못했습니다. 다시 누르거나 끌어 영역을 표시하세요.' : undefined);
		if (!n) summary.textContent += ' · 20개까지 표시할 수 있습니다.';
	};
	const area = (start: Point, end?: Point) => {
		const region = pins.region(size, start, end);
		add(region && { region });
	};
	/** 같은 점에 겹친 물체는 한 건을 직접 고르기 전까지 번호에 넣지 않는다. */
	const choose = async (point: Point, touch: boolean) => {
		if (!lookup || !pins.nextNumber(numbers())) return area(point);
		const query = new AbortController();
		looking = query;
		paint('대상을 찾는 중…');
		const found = await lookup(point, touch, query.signal).catch(() => null);
		if (query !== looking) return;
		if (!found) return add(null);
		if (!found.length) return area(point);
		if (found.length === 1) return add(found[0]);
		for (const pick of found) {
			const candidate = button(doc, 'ph-review-choice', pick.object ? pins.objectCaption(pick.object) : '영역');
			candidate.addEventListener('click', () => {
				if (query !== looking) return;
				add(pick);
				surface.focus();
			});
			choices.append(candidate);
		}
		paint('대상을 하나 고르세요.');
		choices.querySelector('button')?.focus();
	};
	const position = (e: PointerEvent) => {
		const rect = surface.getBoundingClientRect();
		return { x: (e.clientX - rect.left) * size.w / rect.width, y: (e.clientY - rect.top) * size.h / rect.height };
	};
	surface.addEventListener('pointerdown', (event) => {
		if (closed || event.button || !event.isPrimary || waiting()) return;
		drag = { id: event.pointerId, start: position(event) };
		surface.setPointerCapture(event.pointerId);
		busy(true);
	});
	surface.addEventListener('pointermove', (event) => {
		if (event.pointerId !== drag?.id) return;
		const region = pins.region(size, drag.start, position(event));
		paint();
		if (region) surface.append(box(region, ''));
	});
	const abandon = (event: PointerEvent) => {
		if (event.pointerId !== drag?.id) return;
		drag = undefined;
		paint();
	};
	surface.addEventListener('lostpointercapture', abandon);
	surface.addEventListener('pointercancel', abandon);
	surface.addEventListener('pointerup', (event) => {
		if (event.pointerId !== drag?.id) return;
		const { start } = drag;
		drag = undefined;
		const end = position(event);
		if (Math.abs(end.x - start.x) > 5 && Math.abs(end.y - start.y) > 5) area(start, end);
		else void choose(start, event.pointerType === 'touch');
	});
	surface.addEventListener('keydown', (event) => {
		if (closed || waiting() || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.keyCode === 229) return;
		const key = event.key;
		if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return;
		event.preventDefault();
		const step = event.shiftKey ? 1 : 20;
		pointer.x = Math.max(0, Math.min(size.w, pointer.x + (key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0)));
		pointer.y = Math.max(0, Math.min(size.h, pointer.y + (key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0)));
		paint();
		summary.textContent += ' · 가로 ' + pointer.x + ', 세로 ' + pointer.y;
	});
	surface.addEventListener('click', (event) => { if (!event.detail && !closed && !waiting()) area(pointer); });
	undo.addEventListener('click', () => {
		if (closed || waiting()) return;
		list.pop();
		paint();
		if (undo.hidden) surface.focus();
	});
	cancel.addEventListener('click', cancelPick);
	paint();
	preview.append(surface);
	return {
		help, summary, undo, list, surface, choices, cancel, captions, waiting, cancelPick,
		close() {
			closed = true;
			stop();
			surface.disabled = undo.disabled = true;
			cancel.hidden = choices.hidden = true;
		}
	};
}
