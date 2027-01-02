// 사건 하나를 받아 다음 상태와 효과를 정한다. 시계를 읽지 않고, 지금 때는 Tick 으로만 들어온다. 효과를 실제로 하는 쪽은 무대다.
// - 다음: 다음 정지 자리까지 그 자리의 dur 동안 t 를 0 에서 1 로 올린다(틱마다 프레임). 다음 자리의 구간이 다르면 전환이다.
//   이동 도중의 다음은 지금 이동을 끝낸 것으로 보고 곧바로 다음 이동을 시작한다. 마지막 자리로 가는 중이면 그 이동을 끝낸다.
// - 이전·처음·끝·seek: 그 자리의 기준 화면으로 바로 간다(t = 1, 기준 시각, 전환 없음). 이동 도중의 이전은 떠난 자리로 간다.
// - 이동이 t = 1 에 닿거나 건너뛴 때 마지막 프레임과 settle 을 내고, 그 자리에 대기 시간이 있으면 autoAfter 도 함께 낸다.
//   arrived 는 지금 이동의 settled 가 ready 로 온 때 낸다.
// - 장면 시각: 건너뛰어 선 자리와 안팎의 기준 그림을 쓰는 전환은 기준 시각에 머문다. 그런 전환은 도착부터, 나머지는 구간에
//   들어올 때부터 실제 경과만큼 흐른다. 같은 구간 안에서는 멈춤점을 지나도 이어서 흐른다.
// - 앞으로 재생해 도착한 자리에 머무는 동안에는 틱마다 그 이동 번호로 프레임(t = 1)을 낸다. 시각만 흐른다.
// - 전환은 t < 1 인 프레임에만 싣는다. t = 1 에 닿은 프레임과 머무는 프레임은 전환이 없다(짜임이 그 자리의 기준 화면과 같고 시각만 다르다).
import { Fraction, type Instant, MoveNumber, type SceneTime, StopIndex } from './millis.values.ts';
import {
	Anchored,
	type Anchor,
	Arrived,
	AtNextTick,
	AutoDue,
	AutoWait,
	AwaitingSettle,
	Cancelled,
	Deck,
	Dwelling,
	Empty,
	First,
	Flow,
	FlowOnArrival,
	Frame,
	FrameTransition,
	Held,
	Last,
	Moving,
	Next,
	NoAutoWait,
	NoFrameTransition,
	Playback,
	type PlaybackEffect,
	type PlaybackEvent,
	Previous,
	Ready,
	Seek,
	SettleAnswered,
	SettleMove,
	Settled,
	ShowFrame,
	Step,
	type Stop,
	Tick,
	Transitioning,
	WaitAuto
} from './state.model.ts';

/** 처음 상태. 정지 자리가 있으면 이동 번호 0 으로 at 의 기준 화면에 서 있다. 효과는 내지 않는다(무대가 그 자리로 seek 해 첫 프레임을 얻는다) */
export function initialState(deck: Deck, at: StopIndex, now: Instant): Playback {
	if (deck.stops.length === 0) return new Playback(deck, MoveNumber.start(), now, new Empty());
	deck.mustStopAt(at);
	// settle 을 내지 않았으므로 답을 기다리지 않는다
	return new Playback(deck, MoveNumber.start(), now, new Held(at, new SettleAnswered()));
}

const unchanged = (state: Playback): Step => new Step(state, []);

/** 흐르는 장면 시각의 지금 값. 아직 때를 잡지 않았으면 출발 시각이다 */
const timeAt = (flow: Flow, now: Instant): SceneTime => {
	const anchor = flow.anchor;
	if (anchor instanceof Anchored) return flow.from.after(now.since(anchor.clock));
	if (anchor instanceof AtNextTick) return flow.from;
	const unreachable: never = anchor;
	return unreachable;
};

/** 때를 아직 잡지 않았으면 now 로 잡는다 */
const anchorAt = (anchor: Anchor, now: Instant): Anchored => {
	if (anchor instanceof Anchored) return anchor;
	if (anchor instanceof AtNextTick) return new Anchored(now);
	const unreachable: never = anchor;
	return unreachable;
};

const flowAt = (flow: Flow, now: Instant): Flow => new Flow(flow.from, anchorAt(flow.anchor, now));

/** 자동 진행 대기가 있는 자리면 그 효과 */
const autoAfter = (move: MoveNumber, stop: Stop): readonly PlaybackEffect[] => {
	const wait = stop.wait;
	if (wait instanceof AutoWait) return [new WaitAuto(move, wait.ms)];
	if (wait instanceof NoAutoWait) return [];
	const unreachable: never = wait;
	return unreachable;
};

/** 이동이 끝난 때의 효과: 마지막 프레임, 그 이동의 settle, 대기 시간이 있으면 autoAfter */
const arrival = (frame: Frame, deck: Deck): readonly PlaybackEffect[] => [
	new ShowFrame(frame),
	new SettleMove(frame.move),
	// 반복은 실제로 화면이 준비된 뒤부터 표시 시간을 센다.
	...(deck.loop ? [] : autoAfter(frame.move, deck.mustStopAt(frame.stop)))
];

/** 그 자리의 기준 화면으로 건너뛴다. 이동 번호를 올린다 */
const skipTo = (state: Playback, index: StopIndex): Step => {
	const stop = state.deck.mustStopAt(index);
	const move = state.move.next();
	const frame = new Frame(move, index, Fraction.whole(), stop.at, new NoFrameTransition());
	const place = state.deck.loop
		? new Dwelling(index, new Flow(stop.at, new AtNextTick()), new AwaitingSettle())
		: new Held(index, new AwaitingSettle());
	return new Step(new Playback(state.deck, move, state.now, place), arrival(frame, state.deck));
};

/** 도착한 자리의 프레임(도착 프레임과 머무는 동안의 프레임). 도착한 이동의 번호이고 t 는 1, 전환은 없다 */
const dwellFrame = (state: Playback, place: Dwelling, now: Instant): Frame =>
	new Frame(state.move, place.stop, Fraction.whole(), timeAt(place.flow, now), new NoFrameTransition());

/** 기준 그림을 쓰는 전환은 도착 프레임까지 시각을 고정한다. 도중에 다음을 누르면 그 뒤 첫 틱부터 흐른다. */
const movingFlow = (stop: Stop, place: Moving | Transitioning, current: Anchor): Flow =>
	place instanceof Moving ? place.flow : new Flow(stop.at, stop.entry instanceof FlowOnArrival ? current : place.start);

/** 서 있는 자리(from)에서 다음 자리로 가는 이동을 시작한다. flow 는 from 에서의 장면 시각이다. 다음 자리가 없으면 효과가 없다 */
const startNext = (state: Playback, from: StopIndex, flow: Flow): Step => {
	const toIndex = from.next();
	const to = state.deck.stopAt(toIndex);
	if (to === null) {
		return state.deck.loop && state.deck.stops.length > 1 ? skipTo(state, StopIndex.first()) : unchanged(state);
	}
	const here = state.deck.mustStopAt(from);
	const move = state.move.next();
	const crossing = !to.segment.is(here.segment);
	// 구간에 들어오는 순간 도착 화면의 기준 시각에서 출발한다. 같은 구간이면 흐르던 시각을 잇는다
	const nextFlow = crossing ? new Flow(to.at, new AtNextTick()) : flow;
	// 첫 프레임은 아직 지난 시간이 없다. 이동 시간이 0 이면 나누지 않고 바로 도착한다
	const t = to.dur.isZero() ? Fraction.whole() : Fraction.none();
	if (t.isWhole()) {
		const place = new Dwelling(toIndex, nextFlow, new AwaitingSettle());
		const advanced = new Playback(state.deck, move, state.now, place);
		return new Step(advanced, arrival(dwellFrame(advanced, place, state.now), state.deck));
	}
	const transition = crossing ? new FrameTransition(here.segment, t) : new NoFrameTransition();
	const frame = new Frame(move, toIndex, t, timeAt(nextFlow, state.now), transition);
	// 이동은 다음 틱에서 시작한다(누른 순간의 시계를 모른다)
	const place = crossing
		? new Transitioning(toIndex, here.segment, new AtNextTick())
		: new Moving(toIndex, new AtNextTick(), nextFlow);
	return new Step(new Playback(state.deck, move, state.now, place), [new ShowFrame(frame)]);
};

const next = (state: Playback): Step => {
	const place = state.place;
	if (place instanceof Empty) return unchanged(state);
	// 건너뛰어 선 자리에서는 그 자리의 기준 시각에서 흐르기 시작한다
	if (place instanceof Held) {
		return startNext(state, place.stop, new Flow(state.deck.mustStopAt(place.stop).at, new AtNextTick()));
	}
	if (place instanceof Dwelling) return startNext(state, place.stop, place.flow);
	if (place instanceof Moving || place instanceof Transitioning) {
		// 지금 이동을 목표 진행도로 끝낸 것으로 보고 곧바로 다음 이동을 시작한다. 끝낸 이동의 settle 은 내지 않는다.
		// 마지막 자리로 가는 중이었으면 다음 이동이 없으므로 지금 이동을 여기서 끝낸다(마지막 프레임과 settle)
		const stop = state.deck.mustStopAt(place.stop);
		const flow = movingFlow(stop, place, new AtNextTick());
		if (state.deck.stopAt(place.stop.next()) !== null) return startNext(state, place.stop, flow);
		const done = new Dwelling(place.stop, flow, new AwaitingSettle());
		const frame = dwellFrame(state, done, state.now);
		return new Step(new Playback(state.deck, state.move, state.now, done), arrival(frame, state.deck));
	}
	const unreachable: never = place;
	return unreachable;
};

const previous = (state: Playback): Step => {
	const place = state.place;
	if (place instanceof Empty) return unchanged(state);
	// 서 있으면 앞 자리, 가는 중이면 떠난 자리(가는 자리의 앞 자리)다. 거꾸로 움직이지 않고 기준 화면으로 바로 간다
	const before = place.stop.previous();
	return before === null ? unchanged(state) : skipTo(state, before);
};

/** 마지막 정지 자리. 정지 자리가 있는 덱에서만 부른다 */
const lastIndex = (deck: Deck): StopIndex => {
	let index = StopIndex.first();
	for (let after = index.next(); deck.stopAt(after) !== null; after = after.next()) index = after;
	return index;
};

/** 시계가 왔다. 가는 중이면 t 를 올리고, 도착한 자리에 머무는 중이면 시각만 흐른 프레임을 낸다. 건너뛰어 선 자리는 효과가 없다 */
const tick = (state: Playback, event: Tick): Step => {
	// 시계는 되돌아가지 않는다
	const now = state.now.latest(event.now);
	const place = state.place;
	// 건너뛰어 선 자리와 정지 자리가 없는 덱에서는 틱에 효과가 없고 상태도 바꾸지 않는다
	if (place instanceof Empty || place instanceof Held) return unchanged(state);
	if (place instanceof Dwelling) {
		const dwelling = new Dwelling(place.stop, flowAt(place.flow, now), place.settle);
		const advanced = new Playback(state.deck, state.move, now, dwelling);
		return new Step(advanced, [new ShowFrame(dwellFrame(advanced, dwelling, now))]);
	}
	const to = state.deck.mustStopAt(place.stop);
	const start = anchorAt(place.start, now);
	const t = Fraction.of(now.since(start.clock), to.dur);
	const moving =
		place instanceof Moving
			? new Moving(place.stop, start, flowAt(place.flow, now))
			: new Transitioning(place.stop, place.from, start);
	const flow = movingFlow(to, moving, new Anchored(now));
	if (t.isWhole()) {
		const done = new Dwelling(place.stop, flow, new AwaitingSettle());
		const advanced = new Playback(state.deck, state.move, now, done);
		return new Step(advanced, arrival(dwellFrame(advanced, done, now), state.deck));
	}
	const transition = moving instanceof Transitioning ? new FrameTransition(moving.from, t) : new NoFrameTransition();
	const frame = new Frame(state.move, place.stop, t, timeAt(flow, now), transition);
	return new Step(new Playback(state.deck, state.move, now, moving), [new ShowFrame(frame)]);
};

/** 지금 이동의 settle 답. 그 이동의 settle 을 내고 답을 기다리는 자리에서만 받는다. ready 이면 도착이다 */
const settled = (state: Playback, event: Settled): Step => {
	const place = state.place;
	if (!(place instanceof Held || place instanceof Dwelling) || !(place.settle instanceof AwaitingSettle)) return unchanged(state);
	if (!event.move.is(state.move)) return unchanged(state);
	const answered =
		place instanceof Held
			? new Held(place.stop, new SettleAnswered())
			: new Dwelling(place.stop, place.flow, new SettleAnswered());
	const effects: PlaybackEffect[] = [];
	if (event.result instanceof Ready) {
		effects.push(new Arrived(place.stop));
	}
	const { deck } = state;
	if (deck.loop && deck.stops.length > 1 && !(event.result instanceof Cancelled)) {
		const { wait } = deck.mustStopAt(place.stop);
		const delay = wait instanceof AutoWait ? wait.ms : deck.loop;
		// 이웃 장의 준비 실패도 이 이동의 실패라서 정한 시간을 그대로 지킨다. 모두 실패해도 초당 한 자리까지만 넘긴다.
		effects.push(new WaitAuto(state.move, event.result instanceof Ready ? delay : delay.atLeastOneSecond()));
	}
	return new Step(new Playback(state.deck, state.move, state.now, answered), effects);
};

/** 지금 이동이 건 자동 진행 대기가 끝났으면 다음으로 간다. 지난 이동의 대기면 효과가 없다 */
const autoDue = (state: Playback, event: AutoDue): Step => {
	const place = state.place;
	if (!(place instanceof Held || place instanceof Dwelling) || !event.move.is(state.move)) return unchanged(state);
	return next(state);
};

/** 사건 하나를 받아 다음 상태와 효과를 정한다 */
export function step(state: Playback, event: PlaybackEvent): Step {
	if (event instanceof Next) return next(state);
	if (event instanceof Previous) return previous(state);
	// 정지 자리가 없는 덱은 아래 어느 사건에도 효과가 없다
	if (state.place instanceof Empty) return unchanged(state);
	if (event instanceof First) return skipTo(state, StopIndex.first());
	if (event instanceof Last) return skipTo(state, lastIndex(state.deck));
	if (event instanceof Seek) return state.deck.stopAt(event.stop) === null ? unchanged(state) : skipTo(state, event.stop);
	if (event instanceof Tick) return tick(state, event);
	if (event instanceof Settled) return settled(state, event);
	if (event instanceof AutoDue) return autoDue(state, event);
	const unreachable: never = event;
	return unreachable;
}
