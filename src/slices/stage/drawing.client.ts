import { createControlButton } from './control-button.client.ts';
import type { DrawingTool, TraceJson } from './ports.ts';

// 두 창이 같은 층을 쓴다. 위치는 매번 지금 그림의 경계에서 읽고, 발표 화면이 받은 점만 두 창에 그린다.
export function createDrawing(root: HTMLElement, o: {
	canvas(): { w: number; h: number } | null;
	select(tool: DrawingTool): void;
	send(data: TraceJson): void;
}) {
	const doc = root.ownerDocument;
	const win = doc.defaultView!;
	const layer = doc.createElement('div');
	layer.className = 'ph-drawing';
	layer.setAttribute('aria-hidden', 'true');
	const dot = doc.createElement('div');
	dot.className = 'ph-laser-dot';
	dot.hidden = true;
	layer.append(dot);
	root.append(layer);

	let active: DrawingTool = 'off';
	let turn: number | undefined;
	let frame: number | undefined;
	let spot: TraceJson['point'] = null;
	let beat: number | undefined;
	const buttons = doc.createElement('div');
	buttons.className = 'ph-ink-tools';
	const toggle = (): void => o.select(active === 'laser' ? 'off' : 'laser');
	const laser = createControlButton(doc, { className: 'ph-laser', key: 'L', press: toggle });
	laser.show('레이저 포인터', 'M5 12a7 7 0 1 1 14 0a7 7 0 1 1-14 0M10 12a2 2 0 1 0 4 0a2 2 0 1 0-4 0M12 2v3m0 14v3M2 12h3m14 0h3');
	buttons.append(laser.element);

	const flush = (): void => {
		frame = undefined;
		o.send({ kind: 'laser', point: spot });
	};
	const schedule = (): void => { frame ??= win.requestAnimationFrame(flush); };
	const leave = (): void => {
		if (!spot) return;
		spot = null;
		win.clearInterval(beat);
		beat = undefined;
		schedule();
	};
	const move = (event: PointerEvent): void => {
		if (!event.isPrimary || active !== 'laser') return;
		const { left, top, width, height } = layer.getBoundingClientRect();
		const canvas = o.canvas();
		const x = (event.clientX - left) / width;
		const y = (event.clientY - top) / height;
		if (!canvas || !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return leave();
		spot = { x: x * canvas.w, y: y * canvas.h };
		schedule();
		beat ??= win.setInterval(schedule, 1000);
	};
	const up = (event: PointerEvent): void => {
		if (event.pointerType !== 'mouse') leave();
	};
	const reset = (): void => {
		leave();
		if (frame !== undefined) win.cancelAnimationFrame(frame);
		frame = undefined;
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
		key: (code: string) => code === 'KeyL' || (code === 'Escape' && active !== 'off') ? toggle : null,
		draw(tool: DrawingTool, next: number | undefined, blocked: boolean) {
			if (next !== turn || active !== tool || blocked) reset();
			turn = next;
			active = blocked ? 'off' : tool;
			layer.dataset.tool = active;
			laser.element.disabled = blocked;
			laser.element.setAttribute('aria-pressed', String(active === 'laser'));
		},
		show(data: TraceJson) {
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
			laser.close();
			layer.remove();
			buttons.remove();
		}
	};
}
