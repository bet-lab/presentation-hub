import type { RequestPin } from './mark-request.client.ts';
import { button, element } from './parts.client.ts';

type Point = { x: number; y: number };
type Size = { w: number; h: number };
export type RequestPins = {
	markName(n: number): string;
	nextNumber(text: string): number | null;
	region(size: Size, start: Point, end?: Point): RequestPin['region'] | null;
};

/** 받은 정지 그림 위에만 표시한다. 전송 본문은 편집하지 않고 번호는 대상 영역에만 붙인다. */
export function pinPicker(preview: HTMLElement, size: Size, pins: RequestPins) {
	const doc = preview.ownerDocument;
	const surface = button(doc, 'ph-review-surface', '');
	surface.setAttribute('aria-label', '수정할 영역 표시');
	const help = element(doc, 'p', 'ph-mark-meta', '그림을 누르거나 끌어 영역을 표시하세요.');
	help.append(element(doc, 'span', 'ph-review-key-help', ' 방향키로 위치를 옮기고 Enter로 찍을 수 있습니다.'));
	help.id = 'ph-review-pin-help';
	surface.setAttribute('aria-describedby', help.id);
	const summary = element(doc, 'span', '');
	summary.setAttribute('aria-live', 'polite');
	const undo = button(doc, '', '마지막 영역 취소');
	const list: RequestPin[] = [];
	const cursor = element(doc, 'span', 'ph-review-cursor');
	const pointer = { x: size.w / 2, y: size.h / 2 };
	const box = (region: RequestPin['region'], label: string) => {
		const node = element(doc, 'span', 'ph-review-region');
		node.style.left = 100 * region.x / size.w + '%';
		node.style.top = 100 * region.y / size.h + '%';
		node.style.width = 100 * region.w / size.w + '%';
		node.style.height = 100 * region.h / size.h + '%';
		if (label) node.append(element(doc, 'span', '', label));
		return node;
	};
	const numbers = () => list.map(({ n }) => pins.markName(n)).join(' ');
	const paint = () => {
		surface.replaceChildren(cursor, ...list.map(({ region, n }) => box(region, pins.markName(n))));
		cursor.style.left = 100 * pointer.x / size.w + '%';
		cursor.style.top = 100 * pointer.y / size.h + '%';
		summary.textContent = list.length ? '선택한 영역 ' + numbers() : '선택한 영역 없음';
		undo.hidden = !list.length;
	};
	const add = (start: Point, end?: Point) => {
		const n = pins.nextNumber(numbers());
		const region = pins.region(size, start, end);
		if (n && region) list.push({ n, region });
		paint();
		if (!n) summary.textContent += ' · 영역은 20개까지 표시할 수 있습니다.';
	};
	const position = (e: PointerEvent) => {
		const rect = surface.getBoundingClientRect();
		return { x: (e.clientX - rect.left) * size.w / rect.width, y: (e.clientY - rect.top) * size.h / rect.height };
	};
	let drag: { id: number; start: Point } | undefined;
	surface.addEventListener('pointerdown', (event) => {
		if (event.button || !event.isPrimary || drag) return;
		drag = { id: event.pointerId, start: position(event) };
		surface.setPointerCapture(event.pointerId);
	});
	surface.addEventListener('pointermove', (event) => {
		if (event.pointerId !== drag?.id) return;
		const region = pins.region(size, drag.start, position(event));
		paint();
		if (region) surface.append(box(region, ''));
	});
	surface.addEventListener('lostpointercapture', () => { drag = undefined; paint(); });
	surface.addEventListener('pointerup', (event) => {
		if (event.pointerId !== drag?.id) return;
		const { start } = drag;
		drag = undefined;
		const end = position(event);
		add(start, Math.abs(end.x - start.x) > 5 && Math.abs(end.y - start.y) > 5 ? end : undefined);
	});
	surface.addEventListener('keydown', (event) => {
		if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.keyCode === 229) return;
		const key = event.key;
		if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return;
		event.preventDefault();
		const step = event.shiftKey ? 1 : 20;
		pointer.x = Math.max(0, Math.min(size.w, pointer.x + (key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0)));
		pointer.y = Math.max(0, Math.min(size.h, pointer.y + (key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0)));
		paint();
		summary.textContent += ' · 가로 ' + pointer.x + ', 세로 ' + pointer.y;
	});
	surface.addEventListener('click', (event) => { if (event.detail === 0) add(pointer); });
	undo.addEventListener('click', () => {
		list.pop();
		paint();
		if (undo.hidden) surface.focus();
	});
	paint();
	preview.append(surface);
	return { help, summary, undo, list, surface };
}
