import { TOOL } from './annotation.client.ts';
import type { LogicalCanvas } from './canvas.values.ts';
import { createDrawing } from './drawing.client.ts';
import type { StageEffects } from './effects.client.ts';
import { stagePlacement, type ViewSource } from './mount.client.ts';
import type { DrawingTool, TraceJson } from './ports.ts';
import type { ScreenZoom } from './screen-zoom.client.ts';

// 발표 화면이 도구를 고른다. 확대와 차례를 공유해, 다른 도구가 그림을 가져간 뒤의 늦은 입력도 버린다.
export function createScreenDrawing(root: HTMLElement, o: {
	canvas(): LogicalCanvas | null;
	view: ViewSource;
	effects: StageEffects;
	zoom: ScreenZoom;
	covered(): boolean;
	took(): void;
	relay(turn: number, data: TraceJson): void;
}) {
	let tool: DrawingTool = 'off';
	let owner: string | null = null;
	let cancel: (() => void) | undefined;
	const ready = () => !o.covered() && !o.zoom.region() && !root.ownerDocument.documentElement.hasAttribute(TOOL);
	const fit = (): void => {
		const canvas = o.canvas();
		const pos = canvas && stagePlacement(o.view, canvas);
		if (!canvas || !pos) return;
		Object.assign(drawing.layer.style, {
			left: pos.ox + 'px', top: pos.oy + 'px', width: canvas.width * pos.s + 'px', height: canvas.height * pos.s + 'px'
		});
	};
	const reset = (): void => {
		cancel?.();
		cancel = undefined;
		owner = null;
		tool = 'off';
		drawing.draw(tool, o.zoom.turn(), !ready());
	};
	const select = (next: DrawingTool, turn: number): void => {
		if (turn !== o.zoom.turn() || !ready() || !o.canvas() || next === tool) return;
		reset();
		if (next !== 'off') o.took();
		tool = next;
		o.zoom.yield();
		fit();
		drawing.draw(tool, o.zoom.turn(), false);
	};
	const left = (win: string): void => {
		if (owner === win) select('off', o.zoom.turn());
	};
	const receive = (win: string | null, turn: number, data: TraceJson): void => {
		if (turn !== o.zoom.turn() || !ready() || tool !== 'laser') return;
		const canvas = o.canvas();
		if (!canvas || (data.point && (data.point.x > canvas.width || data.point.y > canvas.height))) return;
		if (!data.point && owner !== win) return;
		cancel?.();
		owner = data.point && win;
		cancel = win && data.point ? o.effects.after(3500, () => left(win)) : undefined;
		drawing.show(data);
		o.relay(turn, data);
	};
	const drawing = createDrawing(root, {
		canvas: () => {
			const c = o.canvas();
			return c && { w: c.width, h: c.height };
		},
		select: (next) => select(next, o.zoom.turn()),
		send: (data) => receive(null, o.zoom.turn(), data)
	});
	reset();
	const win = root.ownerDocument.defaultView;
	win?.addEventListener('resize', fit);
	return {
		tool: () => tool, select, reset, left, receive, buttons: drawing.buttons, key: drawing.key,
		close() {
			cancel?.();
			win?.removeEventListener('resize', fit);
			drawing.close();
		}
	};
}
