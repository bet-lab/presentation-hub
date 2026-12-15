// 경계. 준비됨(settle)의 결과를 재생에 돌려줄 사건 { settled: <이동 번호>, result } 으로 쓴다.
import { SettleCancelled, SettleFailed, SettleTimedOut, Settled, type SettleResult } from './ready.model.ts';

export type SettledJson = { settled: number; result: 'ready' | 'cancelled' | 'timeout' | 'failed' };

/** 이동 move 의 settle 결과를 사건으로 쓴다. 실패의 까닭은 싣지 않는다(재생은 결과만 본다) */
export function settledJson(move: number, result: SettleResult): SettledJson {
	if (result instanceof Settled) return { settled: move, result: 'ready' };
	if (result instanceof SettleCancelled) return { settled: move, result: 'cancelled' };
	if (result instanceof SettleTimedOut) return { settled: move, result: 'timeout' };
	if (result instanceof SettleFailed) return { settled: move, result: 'failed' };
	const unreachable: never = result;
	return unreachable;
}
