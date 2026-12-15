import { Mode, Phase, type Progress, type SceneTime } from './scene-input.values.ts';
import type { DeckPlan, StopPlan } from './deck.model.ts';
import { StageInput } from './load.model.ts';
import { Hidden, SegmentDraw, Transition, Visible, type Frame, type SegmentPlan } from './segment.model.ts';

// 한 프레임에서 띄울 구간 셋(설계 6.4절)과 구간마다의 phase·입력, 그리고 어느 구간을 보일지를 정한다.

/**
 * 어느 구간을 보일지. 전환의 모양(교차, 밀기, 이어 가기)을 그리기 전까지는 자르기처럼 보인다: 들어오는 구간(전환이 없으면 지금
 * 구간)만 보이고, 나가는 구간과 미리 띄운 구간은 숨긴다. 전환을 그릴 때 이 함수가 바뀐다.
 */
export function visibility(phase: Phase): Visible | Hidden {
	return phase.is(Phase.entering()) || phase.is(Phase.active()) ? new Visible() : new Hidden();
}

const stopsOf = (plan: DeckPlan, segment: SegmentPlan): readonly StopPlan[] => plan.stops.filter((stop) => stop.segment.is(segment.index));
/** 구간의 첫 정지 자리(도착 화면). 정지 자리가 없는 구간이면 null 이다 */
const firstStop = (plan: DeckPlan, segment: SegmentPlan): StopPlan | null => stopsOf(plan, segment)[0] ?? null;
/** 구간의 마지막 정지 자리. 정지 자리가 없는 구간이면 null 이다 */
const lastStop = (plan: DeckPlan, segment: SegmentPlan): StopPlan | null => stopsOf(plan, segment).at(-1) ?? null;

const inputOf = (plan: DeckPlan, segment: SegmentPlan, progress: Progress, time: SceneTime, phase: Phase): StageInput =>
	new StageInput(progress, time, segment.props, phase, Mode.edit(), segment.seed, plan.canvas);

/**
 * 프레임 하나에서 띄울 구간과 그 입력. 프레임의 정지 자리가 속한 구간(지금 구간)과 그 앞뒤 구간, 전환 중이면 나가는 구간까지를 덱
 * 차례로 돌려준다. 그 밖의 구간은 내린다.
 * - phase: 전환 중이면 나가는 구간이 leaving, 지금 구간이 entering 이다. 전환이 없으면 지금 구간이 active 다. 나머지는 미리 띄운
 *   구간이라 idle 이다.
 * - 지금 구간의 진행도는 진행도 포트로 얻은 progress, 시각은 프레임의 time 이다. 지금 구간보다 앞의 구간은 그 구간의 마지막 정지
 *   자리의, 뒤의 구간은 첫 정지 자리(도착 화면)의 기준 화면(그 자리의 진행도와 기준 시각)이다. 정지 자리가 없는 구간은 띄우지 않는다.
 * - mode 는 허브 화면에 넣은 플레이어(embed)가 그리는 편집 화면(edit)이다.
 * 프레임의 정지 자리가 덱 밖이면 부른 쪽의 결함이라 던진다.
 */
export function frameSegments(plan: DeckPlan, frame: Frame, progress: Progress): readonly SegmentDraw[] {
	const stop = plan.stops[frame.stop.value];
	if (stop === undefined) throw new RangeError(`정지 자리 번호가 덱 밖이다: ${frame.stop.value}`);
	const current = stop.segment;
	const transition = frame.transition;
	const leaving = transition instanceof Transition ? transition.from : null;
	const draws: SegmentDraw[] = [];
	for (const segment of plan.segments) {
		const near = Math.abs(segment.index.value - current.value) <= 1;
		const isLeaving = leaving !== null && segment.index.is(leaving) && !segment.index.is(current);
		if (!near && !isLeaving) continue;
		let phase: Phase;
		if (segment.index.is(current)) phase = leaving === null ? Phase.active() : Phase.entering();
		else phase = isLeaving ? Phase.leaving() : Phase.idle();
		if (segment.index.is(current)) {
			draws.push(new SegmentDraw(segment, inputOf(plan, segment, progress, frame.time, phase), visibility(phase)));
			continue;
		}
		const reference = segment.index.value < current.value ? lastStop(plan, segment) : firstStop(plan, segment);
		if (reference === null) continue;
		draws.push(new SegmentDraw(segment, inputOf(plan, segment, reference.progress, reference.time, phase), visibility(phase)));
	}
	return draws;
}
