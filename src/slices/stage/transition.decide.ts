import { Scale, type LogicalCanvas } from './canvas.values.ts';
import { Detail, Fraction, SegmentIndex, StackOrder } from './deck.values.ts';
import type { DeckPlan } from './deck.model.ts';
import {
	ContinueEnter,
	CutEnter,
	EnteringLayer,
	FadeEnter,
	LeavingLayer,
	NoSource,
	PushEnter,
	ZoomEnter,
	TransitionLook,
	type Enter,
	type SegmentPlan
} from './segment.model.ts';

// 한 덱을 구울 때만 빌더가 불리언 리터럴로 바꾼다. 허브와 독립 시험은 모든 그리기를 둔다.
declare const __PH_CUT__: boolean;
declare const __PH_FADE__: boolean;
declare const __PH_CONTINUE__: boolean;
declare const __PH_PUSH__: boolean;
declare const __PH_ZOOM__: boolean;
declare const __PH_CROSS__: boolean;

// 전환의 모습. 나가는 구간과 들어오는 구간을 어떻게 겹쳐 놓을지는 전환의 종류와 t(이징으로 굽힌 뒤)만으로 정한다. 지나온 길을 기억하지
// 않으므로 같은 t 로 다시 가면(되감기, 건너뛰기) 같은 모습이다. 구간의 무대는 불투명한 바탕을 가지므로 위에 쌓인 구간이 다 보이면 아래
// 구간은 보이지 않는다.

/** 장면이 받는 캔버스. 만든 모양을 그대로 두는 구간이면 만든 비율, 아니면 덱의 비율이다 */
export const sceneCanvas = (plan: DeckPlan, segment: SegmentPlan): LogicalCanvas => segment.kept ?? plan.canvas;

/** 두 구간을 같은 그림으로 이을 수 없는 까닭. 화면에 맞춘 방식이 같으면 null 이다 */
export function fitMismatch(plan: DeckPlan, from: SegmentIndex, to: SegmentPlan): Detail | null {
	const source = plan.segments.find((candidate) => candidate.index.is(from));
	return source === undefined || sceneCanvas(plan, source).is(sceneCanvas(plan, to))
		? null
		: Detail.of('화면 맞춤이 다른 슬라이드라 교차로 재생합니다');
}

/**
 * 이어 가기의 원본 구간. 덱을 편 쪽이 짝지은 원본이 있고 그 구간과 씨앗과 화면에 맞춘 방식이 같을 때만 원본이다. 어느 하나라도 다르면
 * 같은 장면이라도 앞부분의 마지막 화면이 그대로 나오지 않으므로 짝이 맞지 않는 것으로 본다
 */
export function continueSource(plan: DeckPlan, segment: SegmentPlan): SegmentIndex | NoSource {
	if (typeof __PH_CONTINUE__ !== 'undefined' && !__PH_CONTINUE__) return new NoSource();
	const from = segment.entrance.continueFrom;
	if (from instanceof NoSource) return from;
	const source = plan.segments.find((candidate) => candidate.index.is(from));
	return source !== undefined && source.seed.value === segment.seed.value && fitMismatch(plan, from, segment) === null ? from : new NoSource();
}

/**
 * 전환이 t 만큼 지났을 때의 모습. source 는 이어 가기의 원본 구간이다(continueSource).
 * - 자르기: t 와 무관하게 들어오는 구간만 보인다.
 * - 페이드: 앞 절반에 나가는 구간이 다 사라지고, 뒤 절반에 들어오는 구간이 나타난다. 가운데에서는 무대 뒤의 바탕만 보인다.
 * - 짝이 맞는 이어 가기: 들어오는 구간(원본의 마지막 화면과 같은 화면이다)을 아래에 다 보이게 두고, 나가는 구간이 그 위에서 물러난다.
 * - 밀기: 두 구간을 왼쪽으로 한 폭만큼 옮긴다. 나가는 쪽과 들어오는 쪽의 바깥에 놓인 몫은 각각 t 와 1 − t 다.
 * - 확대: 들어오는 구간이 앞 구간 위에서 중심을 고정한 채 90%에서 100%까지 커지며 나타난다.
 * - 교차, 그리고 짝이 맞지 않는 이어 가기와 그 밖의 전환: 나가는 구간을 아래에 다 보이게 두고, 들어오는 구간이 그 위에서 나타난다.
 */
export function transitionLook(enter: Enter, source: SegmentIndex | NoSource, t: Fraction): TransitionLook {
	if ((typeof __PH_CUT__ === 'undefined' || __PH_CUT__) && enter instanceof CutEnter) {
		return new TransitionLook(
			new LeavingLayer(Fraction.zero(), StackOrder.below()),
			new EnteringLayer(Fraction.one(), StackOrder.above())
		);
	}
	if ((typeof __PH_FADE__ === 'undefined' || __PH_FADE__) && enter instanceof FadeEnter) {
		return new TransitionLook(
			new LeavingLayer(t.through(0, 0.5).complement(), StackOrder.above()),
			new EnteringLayer(t.through(0.5, 1), StackOrder.below())
		);
	}
	if ((typeof __PH_CONTINUE__ === 'undefined' || __PH_CONTINUE__) && enter instanceof ContinueEnter && source instanceof SegmentIndex) {
		return new TransitionLook(
			new LeavingLayer(t.complement(), StackOrder.above()),
			new EnteringLayer(Fraction.one(), StackOrder.below())
		);
	}
	if ((typeof __PH_PUSH__ === 'undefined' || __PH_PUSH__) && enter instanceof PushEnter) {
		return new TransitionLook(
			new LeavingLayer(Fraction.one(), StackOrder.below(), t),
			new EnteringLayer(Fraction.one(), StackOrder.above(), t.complement())
		);
	}
	if ((typeof __PH_ZOOM__ === 'undefined' || __PH_ZOOM__) && enter instanceof ZoomEnter) {
		return new TransitionLook(
			new LeavingLayer(Fraction.one(), StackOrder.below()),
			new EnteringLayer(t, StackOrder.above(), Scale.of(0.9 + 0.1 * t.value))
		);
	}
	if (typeof __PH_CROSS__ === 'undefined' || __PH_CROSS__) {
		return new TransitionLook(new LeavingLayer(Fraction.one(), StackOrder.below()), new EnteringLayer(t, StackOrder.above()));
	}
	throw new Error('구운 덱이 싣지 않은 전환을 요청했다');
}
