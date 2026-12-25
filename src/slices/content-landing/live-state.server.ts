/**
 * 라이브에 확인하지 않은 변경이 없다고 마지막으로 확인한 때를 기억한다. 쓰기 가능 여부를 화면에 알리는 조회만 이 값을 함께 쓴다.
 * 저장과 동기화는 이 값을 보지 않고 시작할 때 트리 전체를 다시 대조한다.
 */
import type { WriteInspection } from './write.wire.ts';

/** 열린 탭이 라이브를 확인하는 주기 15초에 대조하는 시간을 더한 값이다. */
const FRESH_MS = 20_000;

export function createLiveState(now = () => performance.now()) {
	/** 가장 늦게 시작한 대조의 시작 시각과 결과다. 파일은 시작한 때부터 읽으므로 나이도 그때부터 센다. */
	let last = { started: -Infinity, clean: false };
	let turns = 0;
	let writing = false;
	return {
		/** 대조하는 동안 허브가 라이브에 썼다면 앞뒤의 파일이 섞였을 수 있으므로 기억하지 않는다. */
		async inspect(compare: () => Promise<WriteInspection>): Promise<WriteInspection> {
			const started = now();
			const turn = turns;
			let clean = false;
			try {
				const result = await compare();
				clean = result.problem === null;
				return result;
			} finally {
				if (!writing && turn === turns && started >= last.started) last = { started, clean };
			}
		},
		/** 쓰기 차례가 끝나면 그 전에 확인한 값을 잊는다. 중단 기록이 남았는지는 다음 대조가 정한다. */
		async write<T>(job: () => Promise<T>): Promise<T> {
			writing = true;
			try {
				return await job();
			} finally {
				writing = false;
				turns++;
				last = { started: -Infinity, clean: false };
			}
		},
		recentlyClean: () => last.clean && now() - last.started < FRESH_MS
	};
}
