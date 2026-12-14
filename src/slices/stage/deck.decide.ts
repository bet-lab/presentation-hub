import { Mode, Phase, ThemeName, type StopIndex } from './canvas.values.ts';
import type { DeckPlan, StopPlan } from './deck.model.ts';
import { StageInput } from './load.model.ts';

// 편 덱에서 그릴 정지 자리와 그 입력, 걸어 볼 테마의 차례를 정한다.

/** at 번째 정지 자리. 덱 밖이면 null 이다 */
export function stopAt(plan: DeckPlan, at: StopIndex): StopPlan | null {
	return plan.stops[at.value] ?? null;
}

/**
 * 정지 자리의 기준 화면을 그리는 입력. 진행도는 그 자리의 진행도, 시각은 기준 시각, props·seed 는 그 구간의 것, 캔버스는 덱의 것이다.
 * phase 는 멈춰 선 기준 화면이라 다 들어온 상태(active)다. 들어오는 중(entering)과 나가는 중(leaving)은 전환(4b)이 쓴다.
 * mode 는 허브 화면에 넣은 플레이어(embed)가 그리는 편집 화면(edit)이다. 1단계 장면 목록의 load 와 같다.
 */
export function referenceInput(plan: DeckPlan, stop: StopPlan): StageInput {
	return new StageInput(stop.progress, stop.time, stop.props, Phase.active(), Mode.edit(), stop.seed, plan.canvas);
}

/** 걸어 볼 테마의 차례: 고른 테마, 그것이 default 가 아니면 다음에 default */
export function themeCandidates(chosen: ThemeName): readonly ThemeName[] {
	const fallback = ThemeName.fallback();
	return chosen.is(fallback) ? [chosen] : [chosen, fallback];
}
