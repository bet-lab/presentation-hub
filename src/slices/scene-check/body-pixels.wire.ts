// 부제 아래의 빈자리와 본문의 세로 균형을 화소에서 읽는다. 덱 검사는 찍은 그림을, 덱 전체 비교는 브라우저가 그린 화소를 넘긴다.

export type SkippedJson = { reason: 'no-subtitle' | 'intentional-overlap' | 'no-figure' | 'disabled' | 'uncertain-subtitle' };
type ClearanceJson = { gap: number; minimum: number } | SkippedJson | null;
/** 간격을 잴 때는 겹침을 확인하도록 부제 위 한 줄부터 찍는다. balance 는 쏠림을 잴 첫 줄이다 */
export type BodyClipJson = {
	x: number; y: number; width: number; height: number; scale: number;
	balance: number | null; clearance: { minimum: number; left: number; right: number; origin: number; before: number; first: number } | SkippedJson | null;
};
export type BodyResultJson = { body?: { above: number; below: number }; clearance: ClearanceJson };

/** 제목 글자의 가장자리가 번진 줄은 본문으로 세지 않는다 */
const TITLE_EDGE = 2;
/** 바탕과 이만큼 넘게 다른 화소가 한 줄에 둘 이상이면 그 줄에 그림이 있다 */
const DIFFERENT = 6;
/** 빈자리가 이보다 좁으면 그림이 본문 자리의 끝에 닿은 것으로 본다 */
const TOUCHING = 6;
/** 본문의 맨 위에 홀로 있는 이만큼 얇은 선은 제목 밑줄일 수 있다. 제목에서 이만큼 안에 있을 때만 그렇게 본다 */
const RULE = { thick: 4, near: 24 };

/** 부제 아래의 표본 자체가 그림일 수 있다. 부제 뒤에서 색이 갑자기 바뀌고 같은 색이 본문까지 이어지는 열을 찾는다.
 * 부제 위부터 같은 바탕이나 서서히 변하는 그러데이션, 본문 전에 끝난 글자 획은 빼고 본다. */
function alreadyDrawn(rgba: ArrayLike<number>, width: number, left: number, right: number, before: number, first: number): boolean {
	if (first - before < 2) return false;
	const stride = width * 4;
	const differs = (a: number, b: number, limit: number) => {
		for (let c = 0; c < 3; c += 1) if (Math.abs((rgba[a + c] ?? 0) - (rgba[b + c] ?? 0)) > limit) return true;
		return false;
	};
	let previous = -1;
	for (let x = left; x < right; x += 1) {
		const top = before * stride + x * 4;
		const at = first * stride + x * 4;
		let edge = at;
		if (!differs(at, top, DIFFERENT)) continue;
		while (edge > top && !differs(at, edge - stride, 1)) edge -= stride;
		if (edge === at || edge === top || !differs(edge, edge - stride, DIFFERENT)) continue;
		// 이웃한 두 열에서 같은 높이에 그림이 시작해야 한다.
		if (previous === edge - 4) return true;
		previous = edge;
	}
	return false;
}

/** 그림 위의 첫 줄은 부제 간격에 그대로 쓴다. 쏠림을 잴 때만 가장자리에 닿은 그림과 제목 밑줄을 따로 다룬다 */
export function readBody(
	{ width, height, rgba }: { width: number; height: number; rgba: ArrayLike<number> }, clip: BodyClipJson
): BodyResultJson {
	const { clearance, balance } = clip;
	const sample = Math.min((balance ?? 0) + TITLE_EDGE, height - 1) * width * 4;
	const drawn = (row: number, band?: { left: number; right: number; reference: number }): boolean => {
		let count = 0;
		for (let x = band?.left ?? 0; x < (band?.right ?? width); x += 1) {
			const at = (row * width + x) * 4;
			// 가로 그러데이션에서도 같은 열의 바탕색과 견준다
			const start = band ? (band.reference * width + x) * 4 : sample;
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
	const result: BodyResultJson = { clearance: null };
	if (clearance && 'minimum' in clearance) {
		const { first, left, right, origin, before, minimum } = clearance;
		const band = { left, right, reference: first - 1 };
		// 부제의 끝 획이 바탕 표본에 남기도 한다. 바로 아래가 같은 단색으로 비었다면 그 줄을 바탕으로 쓴다.
		const edge = (band.reference * width + left) * 4;
		const blank = (x: number) => {
			const at = (first * width + x) * 4;
			return rgba[at] === rgba[edge] && rgba[at + 1] === rgba[edge + 1] && rgba[at + 2] === rgba[edge + 2];
		};
		let x = left;
		while (x < right && blank(x)) x += 1;
		if (x === right) band.reference = first;
		let top = first;
		if (alreadyDrawn(rgba, width, left, right, before, first)) top = origin;
		else while (top < height && !drawn(top, band)) top += 1;
		result.clearance = top === height ? { reason: 'no-figure' } : { gap: Math.round((top - origin) * clip.scale), minimum };
	} else result.clearance = clearance;
	if (balance === null) return result;
	const first = next(balance + TITLE_EDGE, true);
	if (first >= height) return result;
	let last = height - 1;
	while (!drawn(last)) last -= 1;
	const above = (first - balance) * clip.scale;
	const below = (height - 1 - last) * clip.scale;
	if (Math.min(above, below) < TOUCHING) return result;
	result.body = { above, below };
	const end = next(first, false);
	if (above <= RULE.near && (end - first) * clip.scale <= RULE.thick && end <= last) {
		const underRule = (next(end, true) - end) * clip.scale;
		if (Math.abs(underRule - below) < Math.abs(above - below)) result.body.above = underRule;
	}
	return result;
}
