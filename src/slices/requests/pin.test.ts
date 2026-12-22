import { describe, expect, it } from 'vitest';
import { adjust, atPin, dragPin, pinIssue, pointInPin, positionOfPin, projection, stopOf, type PinView } from './pin.client.ts';

const canvas = { w: 1280, h: 720 };
const segment = { id: 'opening', scene: 'chart', beats: [{ at: 0.25 }, { at: 0.7 }] };
const view: PinView = {
	deck: { id: 'demo', canvas, segments: [segment, { id: 'detail', scene: 'title', beats: [] }] },
	segment, target: { segment: segment.id, beat: 2 }, preview: null, savedTag: null,
	generation: { id: 'v1', sceneMetas: { scenes: [{ id: 'chart' }, { id: 'title' }, { id: 'image' }] } }
};
const region = { x: 788.25, y: 393, w: 252, h: 199.5 };
const target = { segment: segment.id, beat: 0.7, region };

describe('편집기의 요청 대상', () => {
	it('멈춤점 번호 대신 진행도를 쓰고 앞에 다른 멈춤점이 들어와도 같은 자리를 찾는다', () => {
		expect(stopOf(view)?.beat).toBe(0.7);
		expect(atPin(view, target)).toBe(true);
		expect(positionOfPin(view, target)).toEqual(view.target);
		const inserted = { ...segment, beats: [{ at: 0.2 }, ...segment.beats] };
		const next = { ...view, deck: { ...view.deck, segments: [inserted] }, segment: inserted };
		expect(positionOfPin(next, target)).toEqual({ segment: segment.id, beat: 3 });
		expect(atPin(next, target)).toBe(false);
	});

	it('도착과 정확한 진행도만 영역에 연결한다', () => {
		const current: PinView = { ...view, segment: { ...segment, range: [0.1, 1] } };
		expect(stopOf({ ...current, target: { segment: segment.id, beat: 0 } })).toEqual({
			segment: segment.id, at: 0.1, beat: undefined
		});
		expect(stopOf({ ...current, target: { segment: segment.id, progress: 0.7 } })?.beat).toBe(0.7);
		expect(stopOf({ ...current, target: { segment: segment.id, progress: 0.70001 } })).toBeNull();
		expect(stopOf({ ...current, target: { segment: segment.id, t: 0.7 } })).toBeNull();
	});

	it('없는 구간·진행도·장면·영역에는 이동하지 않고 이 덱에 없는 장면도 대신 고르지 않는다', () => {
		expect(positionOfPin(view, { segment: 'missing' })).toBeNull();
		expect(positionOfPin(view, { ...target, beat: 0.700001 })).toBeNull();
		expect(positionOfPin(view, { ...target, region: { ...region, y: 721 } })).toBeNull();
		expect(positionOfPin(view, { scene: 'title' })).toEqual({ segment: 'detail', beat: 0 });
		expect(positionOfPin(view, { scene: 'gone' })).toBeNull();
		expect(pinIssue(view, { scene: 'image' })).toBeNull();
		expect(positionOfPin(view, { scene: 'image' })).toBeNull();
	});
});

describe('허브 덮개의 핀 좌표', () => {
	it.each([720, 800])('1280×%i에서 홀수 너비, 여백, 잘림, 스크롤과 확대를 왕복한다', (h) => {
		const size = { ...canvas, h };
		const layout = { s: 0.375, ox: 1.25, oy: -0.5, width: 483, height: h * 0.375 - 1, batch: 1, dpr: 3 };
		const bounds = { left: 51.75, top: -88.125, width: 1206.5, height: layout.height * 2.5 };
		const box = projection(layout, region);
		const point = pointInPin(size, layout, bounds, {
			x: bounds.left + bounds.width * box.x / 100, y: bounds.top + bounds.height * box.y / 100
		}, true);
		expect(point?.x).toBeCloseTo(region.x, 10);
		expect(point?.y).toBeCloseTo(region.y, 10);
		expect(pointInPin(size, layout, bounds, { x: bounds.left, y: 50 }, true)).toBeNull();
		expect(pointInPin(size, layout, bounds, { x: 9999, y: 9999 }, false)).toEqual({ x: 1280, y: h });
	});

	it('소수 크기의 핀도 오른쪽 아래 모서리까지 옮겨 저장할 수 있다', () => {
		const moved = adjust(canvas, { ...region, w: 101.1, h: 202.9 }, 1280, 720, false);
		expect(pinIssue(view, { ...target, region: moved })).toBeNull();
		expect(moved.x + moved.w).toBe(canvas.w);
		expect(moved.y + moved.h).toBe(canvas.h);
	});

	it('반대로 끈 소수 영역과 모서리를 유지하고 폭이나 높이가 없는 끌기는 확정하지 않는다', () => {
		const start = { x: 1040.25, y: 592.5 };
		expect(dragPin(canvas, region, 'draw', start, region)).toEqual(region);
		expect(dragPin(canvas, region, 'draw', start, { ...start, y: 5 })).toBeNull();
		expect(adjust(canvas, region, 1000, 1000, true)).toEqual({ ...region, w: 491.75, h: 327 });
		expect(adjust(canvas, region, -999, 999, false)).toEqual({ ...region, x: 0, y: 520.5 });
		expect(adjust(canvas, region, -999, -999, true)).toEqual({ ...region, w: 1, h: 1 });
	});
});
