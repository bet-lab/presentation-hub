import { TOOL } from './annotation.client.ts';
import type { LogicalCanvas } from './canvas.values.ts';
import { createDrawing } from './drawing.client.ts';
import type { StageEffects } from './effects.client.ts';
import { stagePlacement, type ViewSource } from './mount.client.ts';
import type { DrawingTool, TraceJson } from './ports.ts';
import type { ScreenZoom } from './screen-zoom.client.ts';

type Point = { x: number; y: number };

// 발표 화면이 도구를 고른다. 확대와 차례를 공유해, 다른 도구가 그림을 가져간 뒤의 늦은 입력도 버린다.
export function createScreenDrawing(root: HTMLElement, o: {
	canvas(): LogicalCanvas | null;
	view: ViewSource;
	moving(): boolean;
	effects: StageEffects;
	zoom: ScreenZoom;
	covered(): boolean;
	pause(on: boolean): void;
	took(): void;
	tell(): void;
	relay(turn: number, data: TraceJson): void;
}) {
	let tool: DrawingTool = 'off';
	// undefined는 손을 뗀 상태, null은 이 창에서 짚거나 긋는 중이다.
	let owner: string | null | undefined;
	let cancel: (() => void) | undefined;
	const lines: Point[][] = [];
	const ready = () => !o.covered() && !o.zoom.region() && !root.ownerDocument.documentElement.hasAttribute(TOOL);
	const fit = (): void => {
		const canvas = o.canvas();
		const pos = canvas && stagePlacement(o.view, canvas);
		if (!canvas || !pos) return;
		Object.assign(drawing.layer.style, {
			left: pos.ox + 'px', top: pos.oy + 'px', width: canvas.width * pos.s + 'px', height: canvas.height * pos.s + 'px'
		});
	};
	const show = (data: TraceJson): void => {
		drawing.show(data);
		o.relay(o.zoom.turn(), data);
	};
	const clear = (): void => {
		if (!lines.length) return;
		lines.length = 0;
		show({ kind: 'clear' });
	};
	const release = (): void => {
		cancel?.();
		cancel = undefined;
		if (tool === 'pen' && owner !== undefined) o.pause(false);
		owner = undefined;
	};
	const reset = (): void => {
		release();
		tool = 'off';
		drawing.draw(tool, o.zoom.turn(), !ready());
	};
	const select = (next: DrawingTool, turn: number): void => {
		if (turn !== o.zoom.turn() || !ready() || !o.canvas() || next === tool) return;
		// 앞 그림을 보이며 다음 그림을 읽는 동안에는 앞 그림 위에 다시 그리지 않는다.
		if (next !== 'off' && o.moving()) return;
		reset();
		if (next !== 'off') o.took();
		// 고르던 확대를 먼저 끝낸다. 그때 바뀐 도구를 마지막으로 알린다.
		o.zoom.end();
		tool = next;
		fit();
		drawing.draw(tool, o.zoom.turn(), false);
		o.tell();
	};
	const left = (win: string): void => {
		if (owner === win) select('off', o.zoom.turn());
	};
	const renew = (win: string | null): void => {
		cancel?.();
		owner = win;
		cancel = win ? o.effects.after(3500, () => left(win)) : undefined;
	};
	const receive = (win: string | null, turn: number, data: TraceJson): void => {
		if (turn !== o.zoom.turn() || !ready() || tool === 'off') return;
		const canvas = o.canvas();
		if (!canvas) return;
		const outside = (p: Point) => p.x > canvas.width || p.y > canvas.height;
		if (data.kind === 'keep') {
			if (owner === win) renew(win);
			return;
		}
		if (data.kind === 'laser') {
			if (tool !== 'laser' || (data.point ? outside(data.point) : owner !== win)) return;
			if (data.point) renew(win);
			else release();
			return show(data);
		}
		if (tool !== 'pen') return;
		if (data.kind === 'undo' || data.kind === 'clear') {
			release();
			if (data.kind === 'clear') clear();
			else if (lines.pop()) show(data);
			// 지운 뒤에 도착한 이전 획의 나머지 점은 버린다.
			o.zoom.yield();
			drawing.draw(tool, o.zoom.turn(), false);
			return;
		}
		if (data.kind === 'end') {
			if (owner === win) release();
			return;
		}
		if (!('points' in data) || data.points.some(outside)) return;
		if (data.kind === 'start') {
			if (owner !== undefined) return;
			lines.push([]);
			o.pause(true);
		} else if (owner !== win) return;
		renew(win);
		const line = lines[lines.length - 1];
		for (const point of data.points) line.push(point);
		show(data);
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
		tool: () => tool, lines: () => lines, select, reset, clear, left, receive, buttons: drawing.buttons, key: drawing.key,
		close() {
			release();
			win?.removeEventListener('resize', fit);
			drawing.close();
		}
	};
}
