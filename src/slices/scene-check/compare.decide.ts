import {
	Drawn,
	Jumped,
	PathMismatch,
	RenderFailed,
	Returned,
	Revisited,
	Rewound,
	RewindMismatch,
	ScreensDiffer,
	Walked,
	type Finding,
	type Mismatch,
	type Rendering,
	type Shot
} from './check.model.ts';

/**
 * 한 장면을 한 캔버스에서 찍은 화면들을 견준다. 화면마다 그 길이 정한 기준 화면 하나와 견준다(referenceOf). 같은 엔진이 같은
 * 크기로 찍은 화면이라 화소 하나, 채널 하나의 차이도 다른 것으로 본다. 찾은 것은 받은 화면의 차례다
 */
export function compareShots(shots: readonly Shot[]): Mismatch[] {
	const found: Mismatch[] = [];
	for (const shot of shots) {
		const reference = referenceOf(shot, shots);
		if (reference === undefined) continue;
		const differing = shot.screen.differingFrom(reference.screen);
		if (differing.none) continue;
		found.push(mismatchOf(reference, shot, differing));
	}
	return found;
}

/** 한 캔버스에서 그린 결과에서 찾은 것. 그리지 못했으면 그 실패 하나이고, 그렸으면 화면의 어긋남과 잰 넘침, 틀린 이름이다 */
export function findingsOf(rendering: Rendering): Finding[] {
	if (rendering instanceof RenderFailed) return [rendering];
	if (rendering instanceof Drawn) {
		const differing = compareShots(rendering.shots).map((mismatch) => new ScreensDiffer(rendering.canvas, mismatch));
		return [...differing, ...rendering.overflows, ...rendering.misnamed];
	}
	const never: never = rendering;
	return never;
}

/**
 * 화면이 견줄 기준. 같은 진행도에서 고른다. 걸어서 닿은 화면은 기준이라 견주지 않는다.
 * - 되감아 온 화면(Rewound)과 바로 건너뛴 화면(Jumped)은 걸어서 처음 닿은 화면과 견준다.
 * - 같은 문서에서 다시 밟은 화면(Revisited)은 그 문서가 처음 밟은 화면(Jumped)과 견준다. 걸어서 닿은 화면과 견주면, 처음 밟을 때부터
 *   길에 따라 달랐던 장면이 그 어긋남을 되감기로 한 번 더 센다.
 * - 처음 뒤에서 돌아온 화면(Returned)은 그 진행도를 본 뒤 뒤에서 되감아 온 화면(Rewound)과 견준다. 걸어서 닿은 화면과 견주면,
 *   되감을 때마다 화면이 달라지는 장면이 그 어긋남을 길로 한 번 더 센다.
 * 어느 쪽도 놓치지 않는다: 다시 밟은 화면이 걸어서 닿은 화면과 다르면, 처음 밟은 화면이 이미 다르거나(path-mismatch) 다시 밟은
 * 화면이 처음 밟은 화면과 다르다(rewind-mismatch). 돌아온 화면도 같은 꼴로 되감아 온 화면이나 그 자신이 걸린다
 */
function referenceOf(shot: Shot, shots: readonly Shot[]): Shot | undefined {
	const route = shot.route;
	const at = (isReference: (other: Shot) => boolean): Shot | undefined =>
		shots.find((other) => other !== shot && isReference(other) && other.progress.equals(shot.progress));
	if (route instanceof Walked) return undefined;
	if (route instanceof Rewound || route instanceof Jumped) return at((other) => other.route instanceof Walked);
	if (route instanceof Revisited) return at((other) => other.route instanceof Jumped);
	if (route instanceof Returned) return at((other) => other.route instanceof Rewound);
	const never: never = route;
	return never;
}

function mismatchOf(reference: Shot, shot: Shot, differing: Mismatch['differing']): Mismatch {
	const route = shot.route;
	if (route instanceof Rewound || route instanceof Revisited) return new RewindMismatch(reference, shot, differing);
	if (route instanceof Jumped || route instanceof Returned) return new PathMismatch(reference, shot, differing);
	if (route instanceof Walked) throw new Error('걸어서 닿은 화면은 기준이다. 견줄 화면이 아니다');
	const never: never = route;
	return never;
}
