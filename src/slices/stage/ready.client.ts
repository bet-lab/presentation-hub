import { Detail } from './deck.values.ts';
import type { StageEffects } from './effects.client.ts';
import { errorMessage } from './message.wire.ts';
import { SettleCancelled, SettleFailed, SettleTimedOut, Settled, type SettleResult } from './ready.model.ts';

// 준비됨. 이동 하나의 장면들이 다 그려졌는지(장면의 ready·update 약속), 문서의 글꼴이 다 받아졌는지(document.fonts.ready)를
// 기다리고, 그 화면이 그려지도록 프레임 둘을 지난다. 더 큰 번호의 이동이 오면 앞 이동의 기다림은 취소로 끝난다.

/** 준비됨의 시간 한도(ms). settle 을 부른 때부터 센다. 테마 글꼴의 한도는 그리기 앞에서 따로 끝나므로 겹쳐 세지 않는다 */
export const SETTLE_TIMEOUT_MS = 15_000;

export type PendingScene = { segment: string; promise: Promise<unknown> };

export type Readiness = {
	/** 이동 move 가 시작했다. 더 작은 번호로 기다리는 settle 은 바로 취소로 끝난다 */
	begin(move: number): void;
	/**
	 * 이동 move 의 준비됨을 기다린다. pending 은 그 이동의 모든 장면의 ready·update 약속이다. 약속이 모두 끝나면 글꼴 준비를 묻고,
	 * 그것도 끝나면 프레임 둘을 지나 준비됨이다. 문서가 숨어 있으면 프레임을 기다리지 않고, 프레임을 기다리는 사이에 숨어도 그때 끝난다(숨은
	 * 탭에서는 프레임이 오지 않는다). 약속 하나가 거절되면 실패이고 그 까닭을 싣는다. 한도를 넘으면 시간 넘김이다. 더 큰 번호가 오면
	 * 취소이고, 취소는 그 뒤에 온 거절과 한도보다 앞선다. 이미 지나간 번호면 바로 취소다. 결과가 난 뒤에는 아무것도 하지 않는다.
	 */
	settle(move: number, pending: readonly PendingScene[]): Promise<SettleResult>;
	/** 기다리는 settle 을 모두 취소로 끝낸다. 그 뒤의 settle 도 바로 취소다 */
	close(): void;
};

export function createReadiness(effects: StageEffects): Readiness {
	let latest: number | null = null;
	let closed = false;
	/** 결과가 나지 않은 settle 마다 그 번호와 취소하는 길 */
	const waiting = new Set<{ readonly move: number; cancel(): void }>();

	const cancelBelow = (move: number): void => {
		for (const entry of [...waiting]) if (entry.move < move) entry.cancel();
	};

	const begin = (move: number): void => {
		if (latest !== null && move <= latest) return;
		latest = move;
		cancelBelow(move);
	};

	const settle = (move: number, pending: readonly PendingScene[]): Promise<SettleResult> => {
		begin(move);
		if (closed || (latest !== null && move < latest)) {
			// 기다리지 않고 취소로 끝나도 넘겨받은 약속의 늦은 거절은 여기서 받는다. 그리기를 기다린 뒤에 settle 을 부르는 쪽은 그 사이
			// 더 새 이동이 왔어도 약속을 넘기므로, 받지 않으면 처리되지 않은 거절로 샌다. 거절의 까닭은 그 이동이 답하지 않으니 버린다
			for (const { promise } of pending) promise.catch(() => {});
			return Promise.resolve(new SettleCancelled());
		}
		return new Promise((resolve) => {
			let finished = false;
			let cancelTimer = (): void => {};
			let cancelFrame = (): void => {};
			let stopListening = (): void => {};
			const entry = { move, cancel: () => finish(new SettleCancelled()) };
			function finish(result: SettleResult): void {
				if (finished) return;
				finished = true;
				waiting.delete(entry);
				cancelTimer();
				cancelFrame();
				stopListening();
				resolve(result);
			}
			/** 남은 프레임을 하나씩 기다린다. 문서가 숨어 있으면 더 기다리지 않는다 */
			const frames = (left: number): void => {
				if (finished) return;
				if (left === 0 || effects.hidden()) {
					finish(new Settled());
					return;
				}
				cancelFrame = effects.frame(() => {
					cancelFrame = () => {};
					frames(left - 1);
				});
			};
			waiting.add(entry);
			const remaining = new Set(pending);
			let phase = '문서의 글꼴';
			cancelTimer = effects.after(SETTLE_TIMEOUT_MS, () => {
				const labels = new Set([...remaining].map((item) => item.segment));
				finish(new SettleTimedOut(Detail.of(labels.size > 0 ? [...labels].join(', ') : phase)));
			});
			// 글꼴 준비는 장면 약속이 다 끝난 뒤에 묻는다. 다 그린 화면이 쓰는 글꼴을 보게 하기 위해서다
			Promise.all(pending.map((item) => item.promise.then(
				() => remaining.delete(item),
				(error: unknown) => {
					finish(new SettleFailed(Detail.of(errorMessage(error)), Detail.of(`${item.segment}: ${errorMessage(error)}`)));
				}
			)))
				.then(() => (finished ? undefined : effects.fontsReady()))
				.then(
					() => {
						if (finished) return;
						phase = '프레임 둘';
						stopListening = effects.onVisibilityChange(() => {
							if (effects.hidden()) finish(new Settled());
						});
						frames(2);
					},
					(error: unknown) => finish(new SettleFailed(Detail.of(errorMessage(error)), Detail.of(`문서의 글꼴: ${errorMessage(error)}`)))
				);
		});
	};

	return {
		begin,
		settle,
		close: () => {
			closed = true;
			for (const entry of [...waiting]) entry.cancel();
		}
	};
}
