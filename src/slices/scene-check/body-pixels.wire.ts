/** 그림의 위와 아래에 남은 빈자리(논리 캔버스 px) */
type BodyGapsJson = { above: number; below: number };

/** 제목 글자의 가장자리가 번진 줄은 본문으로 세지 않는다 */
const TITLE_EDGE = 2;
/** 바탕과 이만큼 넘게 다른 화소가 한 줄에 둘 이상이면 그 줄에 그림이 있다 */
const DIFFERENT = 6;
/** 빈자리가 이보다 좁으면 그림이 본문 자리의 끝에 닿은 것으로 본다 */
const TOUCHING = 6;
/** 본문의 맨 위에 홀로 있는 이만큼 얇은 선은 제목 밑줄일 수 있다. 제목에서 이만큼 안에 있을 때만 그렇게 본다 */
const RULE = { thick: 4, near: 24 };

/**
 * 본문 자리만 찍은 그림에서 바탕과 다른 첫 줄과 마지막 줄을 찾아 위아래의 빈자리를 잰다. 바탕은 왼쪽 위 화소의 색이다. 맨 위에 홀로 있는 얇은
 * 선은 제목 밑줄인지 그림의 윗선인지 화소로 가리지 못하므로, 둘 가운데 덜 치우친 쪽으로 읽는다
 */
export function pixelGaps(
	{ width, height, rgba }: { width: number; height: number; rgba: ArrayLike<number> }, clip: { scale: number }
): BodyGapsJson | null {
	const start = TITLE_EDGE * width * 4;
	const drawn = (row: number): boolean => {
		let count = 0;
		for (let at = row * width * 4; at < (row + 1) * width * 4; at += 4) {
			for (let channel = 0; channel < 3; channel += 1) {
				if (Math.abs((rgba[at + channel] ?? 0) - (rgba[start + channel] ?? 0)) <= DIFFERENT) continue;
				count += 1;
				break;
			}
			if (count === 2) return true;
		}
		return false;
	};
	const next = (from: number, wanted: boolean): number => {
		let row = from;
		while (row < height && drawn(row) !== wanted) row += 1;
		return row;
	};
	const first = next(TITLE_EDGE, true);
	if (first >= height) return null;
	let last = height - 1;
	while (!drawn(last)) last -= 1;
	const [above, below] = [first * clip.scale, (height - 1 - last) * clip.scale];
	if (Math.min(above, below) < TOUCHING) return null;
	const end = next(first, false);
	if (above > RULE.near || (end - first) * clip.scale > RULE.thick || end > last) return { above, below };
	const underRule = (next(end, true) - end) * clip.scale;
	return Math.abs(underRule - below) < Math.abs(above - below) ? { above: underRule, below } : { above, below };
}
