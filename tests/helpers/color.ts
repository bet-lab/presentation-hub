// 시험 매체의 단색(scripts/fixtures/make-probe-media.sh). 영상의 네 구간과 그림의 네 칸이다.
const PROBE_COLORS = [
	['red', [255, 0, 0]],
	['green', [0, 255, 0]],
	['blue', [0, 0, 255]],
	['white', [255, 255, 255]],
	['magenta', [255, 0, 255]],
	['cyan', [0, 255, 255]],
	['yellow', [255, 255, 0]],
	['orange', [255, 128, 0]]
] as const;

export type ColorName = (typeof PROBE_COLORS)[number][0] | 'other';
export type Rgb = readonly [number, number, number];
/** 가른 색과 그 근거로 잰 값. 시험이 실패하면 잰 값이 함께 보인다 */
export type ColorMatch = { color: ColorName; rgb: Rgb };
type Palette = readonly (readonly [ColorName, Rgb])[];

// 채널 사이의 가장 큰 차이
const distance = (a: Rgb, b: Rgb): number => Math.max(...a.map((c, i) => Math.abs(c - (b[i] ?? 0))));

/** palette 에서 가장 가까운 색을 고르되, 채널 하나라도 tolerance 보다 멀면 other 다 */
export function matchColor(rgb: Rgb, palette: Palette, tolerance: number): ColorMatch {
	let color: ColorName = 'other';
	let best = tolerance + 1;
	for (const [name, ref] of palette) {
		const d = distance(rgb, ref);
		if (d < best) {
			color = name;
			best = d;
		}
	}
	return { color, rgb };
}

/**
 * 영상의 단색이 화면에 그려진 값. 색마다 그리는 경로 둘의 값을 둔다.
 * - GPU 합성: 영상은 YUV 변환과 브라우저의 색 관리를 거쳐 원래 값과 다르게 그려진다. 2026-12-13 macOS 에서
 *   Chrome 158 과 WebKit 27.2 의 기본 설정이 0·1·2 초에 그린 값이다(두 엔진의 차이는 채널마다 2 이하).
 * - 디코드한 값 그대로: 같은 Mac 의 Chrome 에 --disable-gpu-compositing 을 주면 (254, 0, 0), (0, 255, 2),
 *   (0, 0, 253) 으로 그린다. ffmpeg 로 디코드한 값 (254, 0, 0), (0, 255, 1), (0, 0, 255) 과 채널마다 2 안이다.
 *   이 값은 GPU 합성의 값에서 채널 하나가 35~63 떨어져 한 기준으로는 묶이지 않는다.
 */
export const VIDEO_COLORS: Palette = [
	['red', [247, 36, 0]],
	['green', [63, 251, 0]],
	['blue', [26, 35, 255]],
	['red', [254, 0, 0]],
	['green', [0, 255, 1]],
	['blue', [0, 0, 254]]
];
// 기준마다 잰 값에서 이만큼까지만 받는다. 영상이 흐려지거나(불투명도 0.7 의 파랑은 (18, 24, 179)) 두 색이 섞이면
// 어느 기준에서도 넘는다
const VIDEO_TOLERANCE = 24;

/** 그림의 네 칸. WebGL 텍스처는 두 엔진 모두 이 값 그대로 그렸다 */
export const PNG_COLORS: Palette = [
	['magenta', [255, 0, 255]],
	['cyan', [0, 255, 255]],
	['yellow', [255, 255, 0]],
	['orange', [255, 128, 0]]
];
const PNG_TOLERANCE = 8;

/** 영상 프레임의 색을 잰 영상 색으로 가른다 */
export const matchVideoColor = (rgb: Rgb): ColorMatch => matchColor(rgb, VIDEO_COLORS, VIDEO_TOLERANCE);

/** 텍스처의 색을 그림의 원색으로 가른다 */
export const matchTextureColor = (rgb: Rgb): ColorMatch => matchColor(rgb, PNG_COLORS, PNG_TOLERANCE);

/**
 * 시험 매체의 여덟 원색 가운데 가장 가까운 것. 채널 하나라도 100 보다 멀면 other 다.
 * 넓은 범위라 대표색을 가르는 데만 쓴다. 온전한 프레임인지는 matchVideoColor·matchTextureColor 로 본다.
 */
export function classify(rgb: Rgb): ColorName {
	return matchColor(rgb, PROBE_COLORS, 100).color;
}
