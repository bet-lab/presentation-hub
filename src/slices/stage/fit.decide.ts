import { Fit, Offset, Scale, type LogicalCanvas, type ViewSize } from './canvas.values.ts';

/**
 * 창 크기는 정수로 반올림되므로, 캔버스와 같은 비의 상자에 담긴 창도 두 축의 배율이 조금 다르다.
 * 그 차이로 넘치는 쪽이 이만큼 안이면 넘치게 두고 잘라, 가장자리에 1px 도 안 되는 띠가 비치지 않게 한다.
 */
const SNAP_PX = 1;

/** 논리 캔버스를 잘리지 않게 화면에 맞춘다. 남는 쪽은 양쪽에 나눠 가운데에 놓는다. */
export function fitCanvas(canvas: LogicalCanvas, view: ViewSize): Fit {
	const byWidth = view.width / canvas.width;
	const byHeight = view.height / canvas.height;
	const contain = Math.min(byWidth, byHeight);
	const cover = Math.max(byWidth, byHeight);
	const overflow = Math.max(canvas.width * cover - view.width, canvas.height * cover - view.height);
	const scale = overflow <= SNAP_PX ? cover : contain;
	return new Fit(
		Scale.of(scale),
		Offset.of((view.width - canvas.width * scale) / 2, (view.height - canvas.height * scale) / 2)
	);
}
