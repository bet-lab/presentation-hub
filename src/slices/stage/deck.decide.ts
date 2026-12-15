import { ThemeName, type StopIndex } from './deck.values.ts';
import type { DeckPlan, StopPlan } from './deck.model.ts';

// 편 덱에서 그릴 정지 자리와 걸어 볼 테마의 차례를 정한다. 키가 옮길 자리는 재생이, 구간마다의 입력은 segment.decide.ts 가 정한다.

/** at 번째 정지 자리. 덱 밖이면 null 이다 */
export function stopAt(plan: DeckPlan, at: StopIndex): StopPlan | null {
	return plan.stops[at.value] ?? null;
}

/** 걸어 볼 테마의 차례: 고른 테마, 그것이 default 가 아니면 다음에 default */
export function themeCandidates(chosen: ThemeName): readonly ThemeName[] {
	const fallback = ThemeName.fallback();
	return chosen.is(fallback) ? [chosen] : [chosen, fallback];
}
