import { CanvasPoint, Fit, Offset, Scale, ZoomRegion, type CanvasBox, type LogicalCanvas, type PixelRatio, type ViewSize } from './canvas.values.ts';

// 발표 화면에서 확대한 영역. 영역은 덱 캔버스의 좌표이고 늘 캔버스와 같은 비율로 캔버스 안에 든다. 창마다 제 크기에 영역을 맞추므로,
// 크기가 다른 창에서도 고른 부분이 밖으로 밀리지 않는다.

/** 한 점을 눌렀을 때의 배율 */
const TAP = 2;
/** 가장 크게 확대하는 배율 */
const MOST = 4;
/** 이보다 작은 배율은 원래 크기와 거의 같아 확대하지 않는다 */
const LEAST = 1.05;

/** 누른 점의 영역 */
export function regionAt(point: CanvasPoint, canvas: LogicalCanvas): ZoomRegion {
	return ZoomRegion.around(point, Scale.of(TAP), canvas);
}

/** 두른 네모를 다 담는 영역. 거의 전체를 둘렀으면 확대할 것이 없어 null 이다 */
export function regionOver(box: CanvasBox, canvas: LogicalCanvas): ZoomRegion | null {
	const zoom = Math.min(canvas.width / box.w, canvas.height / box.h);
	return zoom < LEAST ? null : ZoomRegion.around(box.center, Scale.of(Math.min(zoom, MOST)), canvas);
}

/**
 * 영역이 창에 다 보이게 무대를 놓는다. 비율이 다른 창에서는 옆을 더 보인다. 무대가 창보다 큰 축은 캔버스 밖이 비치지 않게 가장자리에
 * 붙이고, 작은 축은 가운데에 둔다(자리는 원래 크기일 때처럼 기기 픽셀 격자에 놓는다)
 */
export function fitRegion(canvas: LogicalCanvas, view: ViewSize, ratio: PixelRatio, region: ZoomRegion): Fit {
	const scale = Math.min(view.width / region.w, view.height / region.h);
	const offset = (room: number, full: number, center: number): number => {
		const spare = room - full * scale;
		if (spare >= 0) return Math.round((spare / 2) * ratio.value) / ratio.value;
		return Math.max(spare, Math.min(0, room / 2 - center * scale));
	};
	return new Fit(Scale.of(scale), Offset.of(
		offset(view.width, canvas.width, region.center.x), offset(view.height, canvas.height, region.center.y)
	));
}

/** 화면에서 그림을 by(CSS px)만큼 끌었을 때의 영역. placed 는 끌기 전에 놓인 자리다. 이미 다 보이는 축은 옮기지 않는다 */
export function moveRegion(region: ZoomRegion, by: Offset, canvas: LogicalCanvas, view: ViewSize, { scale, offset }: Fit): ZoomRegion {
	const s = scale.value;
	// 비율이 다른 창에서는 보이는 가운데가 영역의 가운데와 다를 수 있다. 보이는 쪽에서 옮겨야 끌자마자 움직인다
	const x = canvas.width * s <= view.width ? region.center.x : (view.width / 2 - offset.x - by.x) / s;
	const y = canvas.height * s <= view.height ? region.center.y : (view.height / 2 - offset.y - by.y) / s;
	return ZoomRegion.around(CanvasPoint.of(x, y), Scale.of(canvas.width / region.w), canvas);
}
