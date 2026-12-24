import { Fit, Offset, Scale, type LogicalCanvas, type PixelRatio, type ViewSize } from './canvas.values.ts';

/**
 * 창 크기는 정수로 반올림되므로, 캔버스와 같은 비의 상자에 담긴 창도 두 축의 배율이 조금 다르다.
 * 그 차이로 넘치는 쪽이 이만큼 안이면 넘치게 두고 잘라, 가장자리에 1px 도 안 되는 띠가 비치지 않게 한다.
 */
const SNAP_PX = 1;

/**
 * 논리 캔버스를 잘리지 않게 화면에 맞춘다. 남는 쪽은 양쪽에 나눠 가운데에 놓는다.
 * 여백이 남는 축의 자리는 기기 픽셀 격자에 놓는다. 남는 폭이 홀수 기기 픽셀이면 가운데가 기기 픽셀 반에 걸려, 무대의 가장자리가 두
 * 기기 픽셀에 걸쳐 흐려지고 Chrome 은 그 기기 픽셀에 테마 바탕을 반쯤 섞은 밝은 줄을 남긴다. 격자에 놓으면 양쪽 여백이 기기 픽셀
 * 하나만큼 다를 수 있다. 반올림은 여백을 음수로 만들지 않고 반대쪽으로 넘치게도 하지 않는다(나눈 여백 x 의 반올림은 2x 를 넘지 않는다).
 * 넘치는 쪽을 자르는 축(자리가 0 이하)은 놓지 않는다. 두 가장자리가 모두 창 밖이라 흐려질 가장자리가 보이지 않고, 격자에 놓으면
 * 한쪽 넘침이 반 px 를 넘어 창이 1px 스크롤된다.
 */
export function fitCanvas(canvas: LogicalCanvas, view: ViewSize, ratio: PixelRatio): Fit {
	const byWidth = view.width / canvas.width;
	const byHeight = view.height / canvas.height;
	const contain = Math.min(byWidth, byHeight);
	const cover = Math.max(byWidth, byHeight);
	const overflow = Math.max(canvas.width * cover - view.width, canvas.height * cover - view.height);
	const scale = overflow <= SNAP_PX ? cover : contain;
	const onGrid = (css: number): number => (css > 0 ? Math.round(css * ratio.value) / ratio.value : css);
	return new Fit(
		Scale.of(scale),
		Offset.of(onGrid((view.width - canvas.width * scale) / 2), onGrid((view.height - canvas.height * scale) / 2))
	);
}

/** 만든 비율이 무대와 다른 장면이 무대 안에 놓이는 배율과 자리. 비율을 지켜 줄이고 가운데에 둔다. 비율이 같으면 제자리다 */
export function fitScene(scene: LogicalCanvas, canvas: LogicalCanvas): Fit {
	const scale = Math.min(canvas.width / scene.width, canvas.height / scene.height);
	return new Fit(Scale.of(scale), Offset.of((canvas.width - scene.width * scale) / 2, (canvas.height - scene.height * scale) / 2));
}
