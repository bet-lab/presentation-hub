// 발표 시계. 화면을 띄워 두고 기다리거나 소개받는 동안은 재지 않고, 처음 선 자리를 떠날 때부터 잰다.
// 이전으로 돌아오거나 처음으로 건너뛰어도 멈추지 않는다. 「다시 재기」는 첫 자리에서는 다음에 떠날 때를 다시 기다리고, 다른 자리에서는
// 그 자리에서 0부터 잰다. 아직 재지 않을 때 누르면 떠나기를 기다리지 않고 바로 재기 시작한다.
// 다시 불러온 문서는 배선이 넘긴 흐른 시간에서 이어 잰다.

export type TalkClock = {
	/** 흐른 시간(ms). 아직 재지 않으면 null 이다 */
	elapsed(): number | null;
	/** 새 이동이 시작될 때마다 그 자리를 알린다. 덱을 열어 처음 선 것도 알린다 */
	stood(at: number): void;
	/** 다시 재기 */
	reset(): void;
};

/** elapsedMs 는 문서를 열 때까지 이미 흐른 시간이다. null 이면 아직 재지 않는다 */
export function createTalkClock(now: () => number, elapsedMs: number | null): TalkClock {
	/** 시계가 0 이던 때 */
	let from = elapsedMs === null ? null : now() - elapsedMs;
	let place: number | null = null;
	return {
		elapsed: () => (from === null ? null : Math.max(0, Math.round(now() - from))),
		stood: (at) => {
			if (from === null && place !== null && at !== place) from = now();
			place = at;
		},
		reset: () => {
			from = from !== null && (place ?? 0) === 0 ? null : now();
		}
	};
}
