import { describe, expect, it } from 'vitest';
import { corners, dragBox, hitBox, newBox, shownBoxes, type Box } from './free-layout.client.ts';

const shape: Box = { kind: 'shape', x: 20, y: 30, width: 80, height: 40, rotation: 0, appear: 0 };
const canvas = { w: 1280, h: 720 };
describe('자유 배치의 조작', () => {
	it('겹침·회전·타원과 등장 문턱을 실제 그리기 순서로 고른다', () => {
		const boxes = [shape, { ...shape, rotation: 90 }, { ...shape, shape: 'ellipse', appear: 1 }];
		const at = { props: { boxes }, beats: [{ at: 0.6 }] };
		const shown = shownBoxes(at, 0.4);
		expect(hitBox(shown, { x: 60, y: 80 }, null, 4)).toEqual({ index: 1, corner: null });
		expect(hitBox(shown, { x: 25, y: 35 }, null, 4)).toEqual({ index: 0, corner: null });
		expect(hitBox(shownBoxes(at, 0.6), { x: 60, y: 50 }, null, 4)?.index).toBe(2);
		expect(hitBox(shownBoxes(at, 0.6), { x: 21, y: 31 }, null, 4)?.index).toBe(0);
		expect(hitBox(shown, { x: 80, y: 10 }, 1, 5)).toEqual({ index: 1, corner: 'nw' });
	});
	it('네 모서리를 당길 때 회전한 상자의 맞은편을 고정하고 폭과 높이를 양수로 지킨다', () => {
		for (let degree = -360; degree < 360; degree += 7) {
			const box = { ...shape, rotation: degree };
			for (const [corner, opposite] of [['ne', 'sw'], ['nw', 'se'], ['se', 'nw'], ['sw', 'ne']] as const) {
				const fixed = corners(box)[opposite];
				const next = dragBox(box, corner, { x: -138, y: 65 }, true, canvas);
				const after = corners({ ...box, ...next })[opposite];
				expect(after.x).toBeCloseTo(fixed.x, 9);
				expect(after.y).toBeCloseTo(fixed.y, 9);
				expect(Math.min(next.width, next.height)).toBeGreaterThanOrEqual(1);
			}
		}
	});
	it('클릭은 격자로 보내지 않고 끌어 놓을 때만 맞춘다. 끝까지 옮겨도 상자를 잃지 않는다', () => {
		expect(dragBox(shape, null, { x: 0, y: 0 }, true, canvas)).toMatchObject({ x: 20, y: 30 });
		expect(dragBox(shape, null, { x: 10, y: 3 }, true, canvas)).toMatchObject({ x: 32, y: 32 });
		expect(dragBox(shape, null, { x: -700, y: 921 }, false, canvas)).toMatchObject({ x: 0, y: 680 });
	});
	it('새 상자는 고른 상자에서 비켜 화면 안에 놓이고, 다른 상자와 같은 자리에 겹치지 않는다', () => {
		const text = { kind: 'text' } as const;
		const first = newBox([shape], 0, canvas, text);
		expect(first).toEqual({
			kind: 'text', x: 44, y: 54, width: 480, height: 80, rotation: 0, appear: 0, group: 0,
			text: '글', color: '--color-text-primary', font: '--font-sans'
		});
		expect(newBox([shape, first], 0, canvas, text)).toMatchObject({ x: 68, y: 78 });
		expect(newBox([{ ...shape, x: 1200, y: 700 }], 0, canvas, text)).toMatchObject({ x: 776, y: 616 });
		expect(newBox([{ ...shape, x: -90, y: -40 }], 0, canvas, text)).toMatchObject({ x: 24, y: 24 });
		expect(newBox([], -1, canvas, text)).toMatchObject({ x: 400, y: 320 });
	});
	it('종류마다 크기와 첫 값이 다르고, 그림과 영상은 받은 참조를 담는다', () => {
		expect(newBox([], -1, canvas, { kind: 'shape' })).toEqual({
			kind: 'shape', x: 480, y: 270, width: 320, height: 180, rotation: 0, appear: 0, group: 0,
			shape: 'rect', fill: '--color-accent-muted', stroke: '--color-accent-muted'
		});
		for (const kind of ['image', 'video'] as const) {
			expect(newBox([], -1, canvas, { kind, src: 'media:a' })).toEqual({
				kind, x: 400, y: 225, width: 480, height: 270, rotation: 0, appear: 0, group: 0, src: 'media:a', alt: '',
				...(kind === 'image' ? { fit: 'whole', zoom: 1, centerX: 0.5, centerY: 0.5 } : {})
			});
		}
	});
	it('작은 화면에서는 비율을 지킨 채 화면의 4분의 3 안으로 줄인다', () => {
		expect(newBox([], -1, { w: 320, h: 180 }, { kind: 'image', src: 'media:a' })).toMatchObject({ x: 40, y: 23, width: 240, height: 135 });
	});
	it.each([['빈 화면', []], ['오른쪽 아래 구석', [{ ...shape, x: 1100, y: 640 }]]])('%s에서 시작해 거듭 더해도 모두 화면 안의 다른 자리에 놓인다', (_, start) => {
		const boxes: ReturnType<typeof newBox>[] = [...start];
		const kinds = [{ kind: 'text' }, { kind: 'shape' }, { kind: 'image', src: 'media:a' }] as const;
		for (let count = 0; count < 60; count++) boxes.push(newBox(boxes, boxes.length - 1, canvas, kinds[count % 3]));
		const added = boxes.slice(start.length);
		expect(new Set(added.map(({ x, y }) => x + ',' + y)).size).toBe(60);
		expect(added.filter(({ x, y, width, height }) => Number(x) < 0 || Number(x) + Number(width) > 1280 ||
			Number(y) < 0 || Number(y) + Number(height) > 720)).toEqual([]);
	});
});
