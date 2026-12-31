/** 틀을 채운 그림의 구도. 배율은 틀을 빈틈없이 채우는 가장 작은 크기가 1 이고, 중심은 원본의 너비와 높이에 대한 비율이다 */
export type PictureCrop = { zoom: number; centerX: number; centerY: number };

/**
 * 틀을 채운(`object-fit: cover`) 그림에서 보일 부분을 고르는 `object-view-box` 값. 그림 요소의 크기는 틀 그대로다.
 * 중심이 끝에 가까우면 빈 곳이 드러나지 않는 데까지만 옮긴다. 자르지 않았거나 그림의 비율(`picture`)을 모르면 값이 없다.
 * `width` 와 `height` 는 틀의 크기를 적은 CSS 길이다. 적지 않으면 그림을 감싼 크기 컨테이너가 틀이다.
 * 편집기가 폭을 바꾼 그림에서는 무대가 그 폭을 `--ph-width` 로 알려 준다.
 */
export function pictureView(
	{ zoom, centerX, centerY }: PictureCrop, picture: number, width = '100cqw', height = '100cqh'
): string | undefined {
	if (zoom === 1 && centerX === 0.5 && centerY === 0.5) return undefined;
	if (!Number.isFinite(picture) || picture <= 0) return undefined;
	// CSS 는 길이끼리 나누지 못해 각도를 거쳐 비율을 얻는다
	const frame = `tan(atan2(var(--ph-width, ${width}), ${height}))`;
	const w = `min(1, ${frame} / ${picture}) / ${zoom}`;
	const h = `min(1, ${picture} / ${frame}) / ${zoom}`;
	const left = `clamp(0, ${centerX} - ${w} / 2, 1 - ${w})`;
	const top = `clamp(0, ${centerY} - ${h} / 2, 1 - ${h})`;
	const share = (value: string): string => `calc((${value}) * 100%)`;
	return `inset(${share(top)} ${share(`1 - ${w} - ${left}`)} ${share(`1 - ${h} - ${top}`)} ${share(left)})`;
}

/**
 * 해독한 그림에 고유 크기가 있는지. 폭이나 높이를 적지 않은 SVG 는 비율만 있어 브라우저가 `object-view-box` 를 무시하는데,
 * `naturalWidth` 에는 대신 셈한 값이 들어 가려내지 못한다.
 */
export async function pictureSized(image: HTMLImageElement): Promise<boolean> {
	try {
		(await createImageBitmap(image, 0, 0, 1, 1)).close();
		return true;
	} catch {
		return false;
	}
}

/** 고유 크기가 없는 그림에서 `pictureView` 와 같은 부분을 그리는 `border-image` 값. 그림 요소의 내용은 `pictureFold` 로 접는다 */
export const pictureBorder = (view: string, url: string): string => `url(${JSON.stringify(url)}) ${view.slice('inset('.length, -1)} fill / 0 stretch`;

/** 그림 요소의 크기를 두고 내용만 접는 왼쪽 안쪽 여백(`box-sizing: border-box`). 무대가 폭을 바꾼 그림에서는 그 폭이다 */
export const pictureFold = 'var(--ph-width, 100%)';
