// 탐침의 정지 자리. 기준 시각(초)이 시험 영상의 빨강(0–1초)·초록(1–2초)·파랑(2–3초) 구간의 가운데에 선다.
export const STOPS: readonly { time: number }[] = [{ time: 0.5 }, { time: 1.5 }, { time: 2.5 }];

export const LAST = STOPS.length - 1;

// 진행도는 at / 2 다(정지 자리 셋).
export function progressAt(at: number): number {
	return at / LAST;
}

// 자리를 정지 자리 번호 안으로 맞춘다. 모르면 처음이다.
export function clampAt(at: number | null): number {
	return at === null ? 0 : Math.min(Math.max(Math.round(at), 0), LAST);
}
