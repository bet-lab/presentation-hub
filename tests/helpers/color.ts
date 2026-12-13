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

// 가장 가까운 시험 색을 고르되, 채널 하나라도 이보다 멀면 어느 색도 아니다. 영상은 YUV 변환과 브라우저의
// 색 관리를 거쳐 값이 달라진다. Chrome 에서 영상의 초록 (0, 255, 0) 은 (63, 251, 0) 으로 그려졌다.
const LIMIT = 100;

const distance = (a: Rgb, b: Rgb): number => Math.max(...a.map((c, i) => Math.abs(c - (b[i] ?? 0))));

/** 잰 색을 시험 매체의 색 이름으로 가른다. 가장 가까운 색도 LIMIT 보다 멀면 other 다 */
export function classify(rgb: Rgb): ColorName {
	let best: ColorName = 'other';
	let bestDistance = LIMIT + 1;
	for (const [name, ref] of PROBE_COLORS) {
		const d = distance(rgb, ref);
		if (d < bestDistance) {
			best = name;
			bestDistance = d;
		}
	}
	return best;
}
