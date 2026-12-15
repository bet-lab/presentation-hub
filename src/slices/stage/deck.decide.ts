import { StopCount, ThemeName, type StopIndex } from './deck.values.ts';
import { InvalidValue } from './scene-input.values.ts';
import { FirstStop, LastStop, NextStop, PreviousStop, type DeckPlan, type StopMove, type StopPlan } from './deck.model.ts';

// 편 덱에서 그릴 정지 자리, key 가 옮긴 자리, 걸어 볼 테마의 차례를 정한다. 구간마다의 입력은 segment.decide.ts 가 정한다.

/** at 번째 정지 자리. 덱 밖이면 null 이다 */
export function stopAt(plan: DeckPlan, at: StopIndex): StopPlan | null {
	return plan.stops[at.value] ?? null;
}

/** 걸어 볼 테마의 차례: 고른 테마, 그것이 default 가 아니면 다음에 default */
export function themeCandidates(chosen: ThemeName): readonly ThemeName[] {
	const fallback = ThemeName.fallback();
	return chosen.is(fallback) ? [chosen] : [chosen, fallback];
}

/**
 * key 가 옮긴 정지 자리. 다음·앞은 한 자리씩, 처음·끝은 덱의 첫·마지막 자리다. 끝에서 더 가면 그 자리에 머문다.
 * 펴진 덱에는 정지 자리가 늘 있으므로 없으면 결함이라 던진다.
 */
export function moveStop(move: StopMove, plan: DeckPlan, at: StopIndex): StopIndex {
	const count = StopCount.parse(plan.stops.length);
	if (count instanceof InvalidValue) throw new RangeError('정지 자리가 없는 덱이다');
	if (move instanceof NextStop) return at.next(count);
	if (move instanceof PreviousStop) return at.previous();
	if (move instanceof FirstStop) return count.first();
	if (move instanceof LastStop) return count.last();
	const never: never = move;
	return never;
}
