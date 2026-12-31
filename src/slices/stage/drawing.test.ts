import { expect, it, vi } from 'vitest';
import { createDrawing } from './drawing.client.ts';
import type { TraceJson } from './ports.ts';

it('프레임마다 레이저는 마지막 점 하나, 펜은 지나온 점을 모두 보내고 차례가 바뀌면 대기 중인 점을 버린다', () => {
	const sent: TraceJson[] = [];
	const drawing = createDrawing(document.body, { canvas: () => ({ w: 1280, h: 720 }), select: () => {}, send: (data) => sent.push(data) });
	const { layer } = drawing;
	const frame = vi.spyOn(window, 'requestAnimationFrame').mockReturnValue(3);
	const tick = () => frame.mock.calls.at(-1)?.[0](0);
	layer.getBoundingClientRect = () => new DOMRect(10, 20, 640, 360);
	const point = (x: number, type = 'pointermove') => layer.dispatchEvent(new PointerEvent(type, { pointerId: 1, isPrimary: true, clientX: x + 10, clientY: 120 }));
	try {
		drawing.draw('laser', 1, false);
		for (let x = 0; x < 100; x++) point(x);
		expect(frame).toHaveBeenCalledTimes(1);
		tick();
		expect(sent.splice(0)).toEqual([{ kind: 'laser', point: { x: 198, y: 200 } }]);
		drawing.draw('pen', 2, false);
		point(0, 'pointerdown');
		for (let x = 1; x <= 100; x++) point(x);
		tick();
		point(101);
		point(102, 'pointerup');
		expect(sent.splice(0)).toEqual([
			{ kind: 'start', points: [{ x: 0, y: 200 }] },
			{ kind: 'add', points: Array.from({ length: 100 }, (_, i) => ({ x: 2 * (i + 1), y: 200 })) },
			{ kind: 'add', points: [{ x: 202, y: 200 }, { x: 204, y: 200 }] },
			{ kind: 'end' }
		]);
		point(0, 'pointerdown');
		point(1);
		drawing.draw('off', 3, false);
		point(2, 'pointerup');
		expect(sent).toEqual([{ kind: 'start', points: [{ x: 0, y: 200 }] }]);
	} finally {
		frame.mockRestore();
		drawing.close();
	}
});
