import { createControlButton } from './control-button.client.ts';
import { createInk } from './ink.client.ts';
import type { DrawingTool, TraceJson } from './ports.ts';

type Point = { x: number; y: number };

// 두 창이 같은 층을 쓴다. 위치는 매번 지금 그림의 경계에서 읽고, 발표 화면이 받은 점만 두 창에 그린다.
export function createDrawing(root: HTMLElement, o: {
	canvas(): { w: number; h: number } | null;
	select(tool: DrawingTool): void;
	send(data: TraceJson): void;
}) {
	const doc = root.ownerDocument;
	const win = doc.defaultView;
	if (!win) throw new Error('그림을 그릴 창이 없다');
	const layer = doc.createElement('div');
	layer.className = 'ph-drawing';
	layer.setAttribute('aria-hidden', 'true');
	const dot = doc.createElement('div');
	dot.className = 'ph-laser-dot';
	dot.hidden = true;
	const ink = createInk(doc);
	layer.append(ink.svg, dot);
	root.append(layer);

	let active: DrawingTool = 'off';
	let turn: number | undefined;
	let frame: number | undefined;
	let spot: Point | null = null;
	let penId: number | null = null;
	let pending: Point[] = [];
	let beat: number | undefined;
	const buttons = doc.createElement('div');
	buttons.className = 'ph-ink-tools';
	const toggle = (tool: DrawingTool) => () => o.select(active === tool ? 'off' : tool);
	const controls = [
		['ph-laser', 'L', '레이저 포인터', toggle('laser'), 'm2.5 19.5 6-6 2 2-6 6a1.41 1.41 0 0 1-2-2z M11.5 12.5l1.5-1.5 M17 1.8v.9M22.2 7h-.9M13.3 3.3l.7.7M20.7 3.3l-.7.7M20.7 10.7l-.7-.7'],
		['ph-pen', 'D', '펜', toggle('pen'), 'M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1 1-5ZM14 6l4 4'],
		['ph-undo-line', 'E', '마지막 선 지우기', () => o.send({ kind: 'undo' }), 'M9 4 3 10l6 6M3 10h11a6 6 0 0 1 0 12h-2'],
		['ph-clear-lines', 'C', '이 장의 필기 비우기', () => o.send({ kind: 'clear' }), 'M3 13 13 3q1-1 2 0l6 6q1 1 0 2L11 21H8l-5-5q-1-1 0-3ZM7 9l8 8M10 21h11']
	] as const;
	const items = controls.map(([className, key, name, press, icon]) => {
		const button = createControlButton(doc, { className, key, press });
		button.show(name, icon);
		if (className === 'ph-laser') {
			const point = doc.createElementNS('http://www.w3.org/2000/svg', 'circle');
			point.setAttribute('cx', '17');
			point.setAttribute('cy', '7');
			point.setAttribute('r', '2.2');
			button.element.querySelector('svg')?.append(point);
		}
		buttons.append(button.element);
		return button;
	});
	const actions = new Map(controls.map(([, key, , press]) => ['Key' + key, press]));
	const flush = (): void => {
		frame = undefined;
		if (active === 'laser') o.send({ kind: 'laser', point: spot });
		else if (pending.length) o.send({ kind: 'add', points: pending });
		pending = [];
	};
	const schedule = (): void => { frame ??= win.requestAnimationFrame(flush); };
	const stop = (): void => {
		if (frame !== undefined) win.cancelAnimationFrame(frame);
		frame = undefined;
		win.clearInterval(beat);
		beat = undefined;
	};
	const leave = (): void => {
		if (!spot && penId === null) return;
		stop();
		spot = null;
		if (penId !== null) {
			flush();
			penId = null;
			o.send({ kind: 'end' });
		} else if (doc.hidden) flush();
		else schedule();
	};
	const move = (event: PointerEvent): void => {
		if (!event.isPrimary || active === 'off') return;
		const down = event.type === 'pointerdown';
		if (active === 'pen' && (down ? event.button !== 0 : event.pointerId !== penId)) return;
		const { left, top, width, height } = layer.getBoundingClientRect();
		const canvas = o.canvas();
		const samples = event.getCoalescedEvents?.();
		for (const sample of samples?.length ? samples : [event]) {
			const x = (sample.clientX - left) / width;
			const y = (sample.clientY - top) / height;
			if (!canvas || !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return leave();
			const point = { x: x * canvas.w, y: y * canvas.h };
			if (active === 'laser') spot = point;
			else if (penId === null) {
				penId = event.pointerId;
				o.send({ kind: 'start', points: [point] });
			} else pending.push(point);
		}
		schedule();
		beat ??= win.setInterval(() => o.send({ kind: 'keep' }), 1000);
	};
	const up = (event: PointerEvent): void => {
		if (event.pointerId === penId) {
			move(event);
			leave();
		} else if (event.isPrimary && event.pointerType !== 'mouse') leave();
	};
	const reset = (): void => {
		stop();
		penId = spot = null;
		pending = [];
		dot.hidden = true;
	};
	layer.addEventListener('pointerdown', move);
	layer.addEventListener('pointermove', move);
	layer.addEventListener('pointerup', up);
	layer.addEventListener('pointercancel', leave);
	layer.addEventListener('pointerleave', leave);
	win.addEventListener('blur', leave);
	doc.addEventListener('visibilitychange', leave);
	return {
		layer, buttons,
		key(code: string) {
			if (code === 'Escape' && active !== 'off') return toggle(active);
			if (active !== 'pen' && (code === 'KeyE' || code === 'KeyC')) return null;
			return actions.get(code) ?? null;
		},
		draw(tool: DrawingTool, next: number | undefined, blocked: boolean) {
			if (next !== turn || active !== tool || blocked) reset();
			turn = next;
			active = blocked ? 'off' : tool;
			layer.dataset.tool = active;
			layer.hidden = blocked;
			const canvas = o.canvas();
			if (canvas) ink.svg.setAttribute('viewBox', '0 0 ' + canvas.w + ' ' + canvas.h);
			for (const item of items) item.element.disabled = blocked;
			items[0].element.setAttribute('aria-pressed', String(active === 'laser'));
			items[1].element.setAttribute('aria-pressed', String(active === 'pen'));
			items[2].element.hidden = items[3].element.hidden = active !== 'pen';
		},
		show(data: TraceJson) {
			if (data.kind !== 'laser') return ink.show(data);
			const canvas = o.canvas();
			dot.hidden = !data.point || !canvas || active !== 'laser';
			if (data.point && canvas) {
				dot.style.left = data.point.x / canvas.w * 100 + '%';
				dot.style.top = data.point.y / canvas.h * 100 + '%';
			}
		},
		close() {
			reset();
			win.removeEventListener('blur', leave);
			doc.removeEventListener('visibilitychange', leave);
			for (const item of items) item.close();
			layer.remove();
			buttons.remove();
		}
	};
}
