// 그림이 화면의 위나 아래 끝까지 찬 구간을 목록과 같은 작은 그림에서 찾는다. 그런 구간을 만든 모양 그대로 가운데에 놓으면 끊긴 자리가 보인다.

type Picture = Pick<ImageData, 'width' | 'height' | 'data'>;

/** 바탕과 다르다고 보는 RGB 차의 합 */
const OTHER = 24;
/** 끝줄에서 바탕과 다른 색이 이만큼을 넘으면 찬 것으로 본다 */
const SHARE = 0.03;

/** 바탕을 고를 때 견줄 화소의 간격 */
const SAMPLE = 3;

const colorAt = ({ width, data }: Picture, x: number, y: number) => {
	const at = (y * width + x) * 4;
	return [data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0] as const;
};
type Color = ReturnType<typeof colorAt>;
const differs = (a: Color, b: Color) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]) > OTHER;

/** 가장 많은 색 */
function baseColor(image: Picture): Color {
	const seen = new Map<number, number>();
	let best = 0;
	for (let y = 1; y < image.height; y += SAMPLE) {
		for (let x = 1; x < image.width; x += SAMPLE) {
			const [r, g, b] = colorAt(image, x, y);
			const key = (r << 16) | (g << 8) | b;
			const count = (seen.get(key) ?? 0) + 1;
			seen.set(key, count);
			if (count > (seen.get(best) ?? 0)) best = key;
		}
	}
	return [best >> 16, (best >> 8) & 255, best & 255];
}

/** 위나 아래 끝까지 그림이 찼는지. 맨 끝줄은 가장자리가 섞여 그려질 수 있어 끝에서 둘째 줄을 본다 */
export function reachesEdge(image: Picture): boolean {
	const base = baseColor(image);
	return [1, image.height - 2].some((y) => {
		let count = 0;
		for (let x = 0; x < image.width; x++) if (differs(colorAt(image, x, y), base)) count++;
		return count / image.width > SHARE;
	});
}
