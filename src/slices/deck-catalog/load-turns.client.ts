// 덱 목록 화면이 시작한 받기의 차례를 센다. 받기가 겹치면 마지막에 시작한 것만 지금 것이라, 먼저 시작한 것이 늦게 끝나도 그 결과를
// 쓰지 않는다. 화면이 사라지면 멈추고, 그 뒤로는 진행 중이던 받기도 새로 시작한 받기도 지금 것이 아니다(결과를 쓰지 않고 알리지 않는다).

export type LoadTurns = {
	/** 받기를 하나 시작한다. 돌려준 함수는 그 받기가 아직 지금 것인지 답한다 */
	start(): () => boolean;
	/** 화면이 사라졌다. 앞으로 어느 받기도 지금 것이 아니다 */
	stop(): void;
};

export function createLoadTurns(): LoadTurns {
	let latest = 0;
	let stopped = false;
	return {
		start: () => {
			latest += 1;
			const mine = latest;
			return () => !stopped && mine === latest;
		},
		stop: () => {
			stopped = true;
		}
	};
}
