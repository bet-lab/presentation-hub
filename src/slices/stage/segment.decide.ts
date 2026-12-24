import type { EaseName, Fraction, SegmentIndex } from './deck.values.ts';
import { Phase, type Mode, type Progress, type SceneTime } from './scene-input.values.ts';
import type { DeckPlan, StopPlan } from './deck.model.ts';
import { StageInput } from './load.model.ts';
import { Hidden, MorphEnter, SegmentDraw, Transition, Visible, type Frame, type SegmentPlan, type Shown, type TransitionLook } from './segment.model.ts';
import { continueSource, fitMismatch, sceneCanvas, transitionLook } from './transition.decide.ts';

// 한 프레임에서 띄울 구간 셋(설계 6.4절)과 구간마다의 phase·입력, 그리고 구간마다 어떻게 보일지를 정한다.

/** 전환의 t(이징 전)를 그 전환의 이징으로 굽힌다. 곡선은 이징 포트가 알고, 무대는 이름을 넘긴다 */
export type Bend = (ease: EaseName, t: Fraction) => Fraction;

const stopsOf = (plan: DeckPlan, segment: SegmentPlan): readonly StopPlan[] => plan.stops.filter((stop) => stop.segment.is(segment.index));
/** 구간의 첫 정지 자리(도착 화면). 정지 자리가 없는 구간이면 null 이다 */
const firstStop = (plan: DeckPlan, segment: SegmentPlan): StopPlan | null => stopsOf(plan, segment)[0] ?? null;
/** 구간의 마지막 정지 자리. 정지 자리가 없는 구간이면 null 이다 */
const lastStop = (plan: DeckPlan, segment: SegmentPlan): StopPlan | null => stopsOf(plan, segment).at(-1) ?? null;

/** 구간의 입력. 장면이 받는 캔버스는 여기서만 정한다 */
const inputOf = (plan: DeckPlan, segment: SegmentPlan, progress: Progress, time: SceneTime, phase: Phase, mode: Mode): StageInput =>
	new StageInput(progress, time, segment.props, phase, mode, segment.seed, sceneCanvas(plan, segment));

/**
 * 프레임 하나에서 띄울 구간과 그 입력, 모습. 프레임의 정지 자리가 속한 구간(지금 구간)과 그 앞뒤 구간, 전환 중이면 나가는 구간까지를 덱
 * 차례로 돌려준다. 그 밖의 구간은 내린다.
 * - phase: 전환 중이면 나가는 구간이 leaving, 지금 구간이 entering 이다. 전환이 없으면 지금 구간이 active 다. 나머지는 미리 띄운
 *   구간이라 idle 이다.
 * - 지금 구간의 진행도는 진행도 포트로 얻은 progress, 시각은 프레임의 time 이다. 지금 구간보다 앞의 구간은 그 구간의 마지막 정지
 *   자리의, 뒤의 구간은 첫 정지 자리(도착 화면)의 기준 화면(그 자리의 진행도와 기준 시각)이다. 정지 자리가 없는 구간은 띄우지 않는다.
 *   모핑 후보가 있고 두 구간을 화면에 맞춘 방식이 같으면 전환 내내 두 기준 화면을 고정한다. 그 밖의 전환은 그리는 쪽이 나가는 구간의 시각을 leavingInput 으로 맞춘다.
 * - 모습: 전환이 없으면 지금 구간만 다 보인다. 전환 중이면 나가는 구간과 들어오는 구간을 겹쳐 놓는다. 겹치는 모양은 들어오는 구간의
 *   전환이 정하고(transition.decide.ts), 그 t 는 프레임의 전환 t 를 들어오는 구간의 이징으로 굽힌(bend) 값이다. 이어 가기의 원본은
 *   덱을 편 쪽이 짝지은 구간과 씨앗과 화면에 맞춘 방식을 견주어 가린다. 미리 띄운 구간은 숨긴다. bend 는 전환 중인 프레임에서만, 한 번 부른다.
 * - mode 는 그 문서가 그리는 화면이다: 허브 화면에 넣은 플레이어(embed)는 편집 화면(edit), 발표 주소는 present, 캡처 화면은 capture.
 *   모든 구간이 같은 mode 를 받는다.
 * - 쪽 틀: 구간마다 입력을 얻은 정지 자리의 쪽 틀이다(지금 구간은 프레임의 정지 자리, 앞뒤 구간은 기준 화면의 정지 자리). 구간에
 *   붙어 그 구간과 함께 겹치고 숨는다.
 * 프레임의 정지 자리가 덱 밖이면 부른 쪽의 결함이라 던진다.
 */
export function frameSegments(plan: DeckPlan, frame: Frame, progress: Progress, bend: Bend, mode: Mode): readonly SegmentDraw[] {
	const stop = plan.stops[frame.stop.value];
	if (stop === undefined) throw new RangeError(`정지 자리 번호가 덱 밖이다: ${frame.stop.value}`);
	const current = stop.segment;
	const transition = frame.transition;
	const leaving = transition instanceof Transition ? transition.from : null;
	const look = transition instanceof Transition && !transition.from.is(current) ? lookOf(plan, current, transition, bend) : null;
	const draws: SegmentDraw[] = [];
	for (const segment of plan.segments) {
		const near = Math.abs(segment.index.value - current.value) <= 1;
		const isLeaving = look !== null && leaving !== null && segment.index.is(leaving);
		if (!near && !isLeaving) continue;
		if (segment.index.is(current)) {
			const phase = leaving === null ? Phase.active() : Phase.entering();
			const shown: Shown = look === null ? new Visible() : look.entering;
			const { enter } = segment.entrance;
			const morphs = look !== null && leaving !== null && enter instanceof MorphEnter && enter.candidates.length > 0 && fitMismatch(plan, leaving, segment) === null;
			const reference = morphs ? firstStop(plan, segment) : null;
			const input = inputOf(plan, segment, reference?.progress ?? progress, reference?.time ?? frame.time, phase, mode);
			draws.push(new SegmentDraw(segment, input, shown, reference?.pageFrame ?? stop.pageFrame));
			continue;
		}
		const reference = segment.index.value < current.value ? lastStop(plan, segment) : firstStop(plan, segment);
		if (reference === null) continue;
		const phase = isLeaving ? Phase.leaving() : Phase.idle();
		const shown: Shown = isLeaving ? look.leaving : new Hidden();
		draws.push(new SegmentDraw(segment, inputOf(plan, segment, reference.progress, reference.time, phase, mode), shown, reference.pageFrame));
	}
	return draws;
}

/**
 * 전환으로 나가는 구간에 줄 입력. planned 는 프레임이 정한 입력(그 구간의 마지막 정지 자리의 기준 화면, phase 는 leaving)이고 onScreen 은
 * 그 구간이 화면에 마지막으로 그려진 입력이다. 앞으로 와서 머물던 구간은 기준 시각보다 뒤까지 그려져 있다. 그 구간을 기준 시각으로
 * 되돌리면 겹쳐 보이는 동안 화면이 되감기므로 그리던 시각에 둔다. 그린 시각이 프레임이 정한 기준 시각보다 앞이면(가는 도중의 다음으로
 * 마지막 자리에 닿기 전에 나간다) 프레임이 정한 그대로다. 가는 도중이어도 앞 자리에서 오래 머물러 그린 시각이 기준 시각을 지났으면
 * 그리던 시각이다. 진행도와 phase 는 늘 planned 의 것이다
 */
export function leavingInput(onScreen: StageInput, planned: StageInput): StageInput {
	return onScreen.time.seconds > planned.time.seconds ? planned.withTime(onScreen.time) : planned;
}

/** 지금 구간으로 들어오는 전환의 이 프레임에서의 모습 */
function lookOf(plan: DeckPlan, current: SegmentIndex, transition: Transition, bend: Bend): TransitionLook {
	const entering = plan.segments.find((segment) => segment.index.is(current));
	if (entering === undefined) throw new RangeError(`정지 자리의 구간이 덱에 없다: ${current.value}`);
	const { enter, ease } = entering.entrance;
	return transitionLook(enter, continueSource(plan, entering), bend(ease, transition.t));
}
