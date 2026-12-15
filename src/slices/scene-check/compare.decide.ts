import {
	Drawn,
	Jumped,
	PathMismatch,
	RenderFailed,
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
 * 한 장면을 한 캔버스에서 찍은 화면들을 견준다. 기준은 같은 진행도에 차례로 걸어서 닿은 화면이다. 되감아 온 화면이 기준과 다르면
 * 되감기 불변식이 깨진 것이고, 바로 건너뛴 화면이 다르면 닿은 길에 따라 화면이 달라진 것이다. 같은 엔진이 같은 크기로 찍은 화면이라
 * 화소 하나, 채널 하나의 차이도 다른 것으로 본다. 찾은 것은 받은 화면의 차례다
 */
export function compareShots(shots: readonly Shot[]): Mismatch[] {
	const found: Mismatch[] = [];
	for (const shot of shots) {
		if (shot.route instanceof Walked) continue;
		const reference = shots.find((other) => other.route instanceof Walked && other.progress.equals(shot.progress));
		if (reference === undefined) continue;
		const differing = shot.screen.differingFrom(reference.screen);
		if (differing.none) continue;
		found.push(mismatchOf(reference, shot, differing));
	}
	return found;
}

/** 한 캔버스에서 그린 결과에서 찾은 것. 그리지 못했으면 그 실패 하나이고, 그렸으면 화면의 어긋남과 잰 넘침이다 */
export function findingsOf(rendering: Rendering): Finding[] {
	if (rendering instanceof RenderFailed) return [rendering];
	if (rendering instanceof Drawn) {
		const differing = compareShots(rendering.shots).map((mismatch) => new ScreensDiffer(rendering.canvas, mismatch));
		return [...differing, ...rendering.overflows];
	}
	const never: never = rendering;
	return never;
}

function mismatchOf(reference: Shot, shot: Shot, differing: Mismatch['differing']): Mismatch {
	const route = shot.route;
	if (route instanceof Rewound) return new RewindMismatch(reference, shot, differing);
	if (route instanceof Jumped) return new PathMismatch(reference, shot, differing);
	if (route instanceof Walked) throw new Error('걸어서 닿은 화면은 기준이다. 견줄 화면이 아니다');
	const never: never = route;
	return never;
}
