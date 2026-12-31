// 펴기와 기준 시각(설계 6.2·6.3절). 구간마다 도착 화면 하나와 멈춤점 수만큼의 정지 자리를 덱 차례로 늘어놓는다.
// 기준 시각은 같은 part 의 구간들(part 가 없으면 그 구간 하나)을 덱 차례로 이어 붙인 정지 자리 목록에서, 처음부터
// 그 자리까지 멈춤점의 이동 시간을 더한 값이다. 도착 화면은 시간을 더하지 않으므로, 나눈 장면 앞부분의 마지막 자리와
// 뒷부분의 도착 화면은 기준 시각이 같고, 그 사이 낱장에서 쓴 시간은 뒷부분으로 넘어가지 않는다.
// 정지 자리로 오는 이동 시간도 여기서 모두 정한다(자르기는 0, 그 밖의 전환은 적힌 dur 나 500, 멈춤점은 적힌 dur 나 장면의 beatDur).
// 정지 자리마다 그 구간의 쪽 틀(쪽 번호와 출처 줄, 또는 없음)도 싣는다(설계 13절).
import { DEFAULT_EASE } from './ease.decide.ts';
import { bodyOf, pairTransition } from './pair.decide.ts';
import {
	AutoBeat,
	ContinueEnter,
	CutEnter,
	FollowsDeckFrame,
	FoundScene,
	FrameOff,
	FrameOn,
	HidesFrame,
	ManualBeat,
	MissingScene,
	MorphEnter,
	Move,
	NoPageFrame,
	OtherEnter,
	PageFrame,
	PartSegment,
	PlannedEnter,
	SegmentPlan,
	SourceOnly,
	Stop,
	Timeline,
	Unset,
	type Beat,
	type Deck,
	type DeckFrame,
	type Enter,
	type SceneLookup,
	type SceneMetas,
	type SegmentFrame,
	type WrittenMove
} from './plan.model.ts';
import { Millis, type PageNumber, Position } from './progress.values.ts';
import { EaseName, TransitionName } from './segment.values.ts';

/** 장면 메타에 없는 장면의 멈춤점 이동 시간(설계 6.3절의 예) */
const MISSING_SCENE_BEAT_DUR = Millis.of(800);
/** 자르기가 아닌 전환에 dur 가 없을 때의 길이 */
const DEFAULT_ENTER_DUR = Millis.of(500);
const EASE = EaseName.of(DEFAULT_EASE);
const CUT = TransitionName.of('cut');
const CONTINUE = TransitionName.of('continue');
const MORPH = TransitionName.of('morph');

/** 적힌 움직임의 빈 칸을 채운다 */
const resolve = (written: WrittenMove, dur: Millis): Move =>
	new Move(written.dur instanceof Unset ? dur : written.dur, written.ease instanceof Unset ? EASE : written.ease);

// 자르기는 시간이 없는 전환이라 길이가 0 이다. 그래서 그 구간의 도착 자리도 이동 시간이 0 이고, 재생은 종류를 따로 가르지 않는다
const plannedEnter = (enter: Enter): PlannedEnter => {
	if (enter instanceof CutEnter) return new PlannedEnter(CUT, new Move(Millis.zero(), EASE), new Unset());
	if (enter instanceof ContinueEnter) return new PlannedEnter(CONTINUE, resolve(enter.move, DEFAULT_ENTER_DUR), enter.params);
	if (enter instanceof MorphEnter) return new PlannedEnter(MORPH, resolve(enter.move, DEFAULT_ENTER_DUR), enter.params);
	if (enter instanceof OtherEnter) return new PlannedEnter(enter.name, resolve(enter.move, DEFAULT_ENTER_DUR), enter.params);
	const unreachable: never = enter;
	return unreachable;
};

const waitOf = (beat: Beat): Millis | Unset => {
	if (beat instanceof AutoBeat) return beat.wait;
	if (beat instanceof ManualBeat) return new Unset();
	const unreachable: never = beat;
	return unreachable;
};

const beatDurOf = (scene: SceneLookup): Millis => {
	if (scene instanceof FoundScene) return scene.meta.beatDur;
	if (scene instanceof MissingScene) return MISSING_SCENE_BEAT_DUR;
	const unreachable: never = scene;
	return unreachable;
};

/**
 * 그 자리 구간의 쪽 틀. 덱이 쪽 틀을 켰고 구간이 끄지 않았을 때만 있다. 쪽 번호는 구간 차례라, 앞 구간이 쪽 틀을 껐어도
 * 건너뛰어 세지 않는다(구간 하나를 꺼도 뒤 구간의 번호가 바뀌지 않는다)
 */
const pageFrameOf = (deck: DeckFrame, segment: SegmentFrame, page: PageNumber): PageFrame | NoPageFrame => {
	if (deck instanceof FrameOff) return new NoPageFrame();
	if (deck instanceof FrameOn) {
		if (segment instanceof HidesFrame) return new NoPageFrame();
		if (segment instanceof SourceOnly) {
			if (segment.source instanceof Unset && deck.footer instanceof Unset) return new NoPageFrame();
			return new PageFrame(new Unset(), segment.source, deck.footer);
		}
		if (segment instanceof FollowsDeckFrame) return new PageFrame(page, segment.source, deck.footer);
		const unreachable: never = segment;
		return unreachable;
	}
	const unreachable: never = deck;
	return unreachable;
};

/** 덱을 구간의 계획과 정지 자리로 편다 */
export function expandDeck(deck: Deck, scenes: SceneMetas): Timeline {
	// part 마다 지금까지 센 이동 시간. part 가 없는 구간은 0 에서 세고 여기 남기지 않는다
	const partElapsed = new Map<string, Millis>();
	const plans: SegmentPlan[] = [];
	const stops: Stop[] = [];
	for (const [segment, at] of Position.each(deck.segments)) {
		const body = bodyOf(segment);
		const scene = scenes.find(body.scene);
		const enter = plannedEnter(body.enter);
		const pageFrame = pageFrameOf(deck.frame, body.frame, deck.firstPage.at(at));
		const part = segment instanceof PartSegment ? segment.part.text : null;
		let total = (part === null ? undefined : partElapsed.get(part)) ?? Millis.zero();
		stops.push(new Stop(at, body.range.start, total, enter.move, new Unset(), pageFrame));
		for (const beat of body.beats) {
			const move = resolve(beat.move, beatDurOf(scene));
			total = total.plus(move.dur);
			stops.push(new Stop(at, beat.at, total, move, waitOf(beat), pageFrame));
		}
		if (part !== null) partElapsed.set(part, total);
		plans.push(new SegmentPlan(segment, scene, enter, pairTransition(deck.segments, at, scene, plans.at(-1))));
	}
	return new Timeline(deck, plans, stops);
}
