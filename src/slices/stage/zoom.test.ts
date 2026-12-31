import { describe, expect, it } from 'vitest';
import { CanvasBox, CanvasPoint, InvalidCanvas, LogicalCanvas, Offset, PixelRatio, ViewSize, type Fit, type ZoomRegion } from './canvas.values.ts';
import { fitRegion, moveRegion, regionAt, regionOver } from './zoom.decide.ts';

// 발표 화면에서 확대한 영역의 계산. 영역은 덱 캔버스의 좌표라, 크기가 다른 창에서도 같은 영역이 다 보인다.

const canvas = LogicalCanvas.parse(1280, 720);
if (canvas instanceof InvalidCanvas) throw new Error('시험의 결함: 캔버스가 아니다');
const size = (width: number, height: number): ViewSize => {
	const view = ViewSize.parse(width, height);
	if (!(view instanceof ViewSize)) throw new Error('시험의 결함: 창 크기가 아니다');
	return view;
};
const must = (region: ZoomRegion | null): ZoomRegion => {
	if (region === null) throw new Error('영역이 없다');
	return region;
};
const box = ({ x, y, w, h }: ZoomRegion): number[] => [x, y, w, h];
/** 그 창에서 보이는 캔버스의 범위 [왼쪽, 위, 오른쪽, 아래] */
const seen = ({ scale, offset }: Fit, view: ViewSize): number[] => [
	Math.max(0, -offset.x / scale.value), Math.max(0, -offset.y / scale.value),
	Math.min(1280, (view.width - offset.x) / scale.value), Math.min(720, (view.height - offset.y) / scale.value)
];

describe('확대할 영역을 고른다', () => {
	it('누른 점을 가운데에 두고 두 배로 확대한다', () => {
		expect(box(regionAt(CanvasPoint.of(640, 360), canvas))).toEqual([320, 180, 640, 360]);
	});

	it('가장자리를 누르면 캔버스 안으로 민다', () => {
		expect(box(regionAt(CanvasPoint.of(0, 0), canvas))).toEqual([0, 0, 640, 360]);
		expect(box(regionAt(CanvasPoint.of(1280, 720), canvas))).toEqual([640, 360, 640, 360]);
	});

	it('끌어 두른 네모는 덱의 비율로 넓혀 모두 담고, 가운데를 지킨다', () => {
		expect(box(must(regionOver(CanvasBox.of(400, 200, 320, 360), canvas)))).toEqual([240, 200, 640, 360]);
		expect(box(must(regionOver(CanvasBox.of(400, 300, 640, 40), canvas)))).toEqual([400, 140, 640, 360]);
	});

	it('아무리 작게 둘러도 네 배까지만 확대하고, 거의 전체를 두르면 확대하지 않는다', () => {
		expect(box(must(regionOver(CanvasBox.of(640, 360, 1, 1), canvas))).slice(2)).toEqual([320, 180]);
		expect(regionOver(CanvasBox.of(10, 10, 1240, 600), canvas)).toBeNull();
		expect(regionOver(CanvasBox.of(0, 0, 5000, 5000), canvas)).toBeNull();
	});
});

describe('확대한 영역을 창에 놓는다', () => {
	const region = must(regionOver(CanvasBox.of(900, 40, 320, 180), canvas));

	it.each([[1920, 1080], [1024, 768], [390, 844], [844, 390], [2560, 1080]])('%i×%i 창에서도 고른 영역이 다 보이고 잘리지 않는다', (width, height) => {
		const view = size(width, height);
		const [left, top, right, bottom] = seen(fitRegion(canvas, view, PixelRatio.one(), region), view);
		expect(left).toBeLessThanOrEqual(region.x + 0.01);
		expect(top).toBeLessThanOrEqual(region.y + 0.01);
		expect(right).toBeGreaterThanOrEqual(region.x + region.w - 0.01);
		expect(bottom).toBeGreaterThanOrEqual(region.y + region.h - 0.01);
	});

	it('비율이 다른 창에서는 옆을 더 보이고, 캔버스 밖의 빈 곳은 무대가 창보다 작을 때만 양쪽에 나눈다', () => {
		const corner = regionAt(CanvasPoint.of(0, 0), canvas);
		// 4:3 창. 세로로 더 보이고, 위쪽 가장자리는 창의 위에 붙는다
		const wide = fitRegion(canvas, size(1024, 768), PixelRatio.one(), corner);
		expect([wide.scale.value, wide.offset.x, wide.offset.y]).toEqual([1.6, 0, 0]);
		// 세로로 긴 창. 확대해도 위아래가 남아 가운데에 선다
		const tall = fitRegion(canvas, size(400, 800), PixelRatio.one(), corner);
		expect([tall.scale.value, tall.offset.x, tall.offset.y]).toEqual([0.625, 0, 175]);
	});
});

describe('확대한 영역을 옮긴다', () => {
	const start = regionAt(CanvasPoint.of(640, 360), canvas);
	const moved = (view: ViewSize, dx: number, dy: number, from = start): number[] =>
		box(moveRegion(from, Offset.of(dx, dy), canvas, view, fitRegion(canvas, view, PixelRatio.one(), from)));

	it('화면에서 끈 만큼 그림이 따라오고, 가장자리에서 멈춘다', () => {
		expect(moved(size(1280, 720), 100, -40)).toEqual([270, 200, 640, 360]);
		expect(moved(size(1280, 720), 9999, -9999)).toEqual([0, 360, 640, 360]);
	});

	it('이미 다 보이는 쪽으로는 옮기지 않는다', () => {
		expect(moved(size(400, 800), 0, 120)).toEqual([320, 180, 640, 360]);
	});

	it('비율이 다른 창의 가장자리에서도 끌자마자 그림이 움직인다', () => {
		const view = size(1024, 768);
		const corner = regionAt(CanvasPoint.of(0, 0), canvas);
		const before = fitRegion(canvas, view, PixelRatio.one(), corner);
		const after = fitRegion(canvas, view, PixelRatio.one(), moveRegion(corner, Offset.of(0, -16), canvas, view, before));
		expect(after.offset.y - before.offset.y).toBeCloseTo(-16);
	});
});
