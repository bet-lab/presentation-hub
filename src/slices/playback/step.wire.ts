// 경계. 재생의 상태(PlaybackJson), 사건, 효과, 키를 JSON 과 도메인 타입 사이에서 바꾼다.
// 무대는 재생의 상태를 뜻 모르는 JSON 으로 들고 있다가 그대로 돌려주므로, 상태와 펴 놓은 덱은 넓은 JSON 으로 받아 여기서 읽는다.
// 꼴이 틀린 JSON 은 부른 쪽(무대·배선)의 결함이라 TypeError 로 던진다.
// 슬라이스끼리 import하지 않으므로 무대가 그리는 프레임의 꼴(stage/ports.ts 의 FrameJson)과 timeline 이 편 덱에서 읽는 칸을
// 여기 다시 적는다. 두 쪽이 같은지는 계약 시험(tests/contract/playback.test.ts)이 본다.
import { KeyCode, PressedKey, RepeatedKey } from './keys.values.ts';
import { Instant, InvalidValue, Millis, MoveNumber, SceneTime, SegmentIndex, StopIndex } from './millis.values.ts';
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
	Failed,
	First,
	Flow,
	FlowOnArrival,
	FlowOnEntry,
	type Frame,
	FrameTransition,
	Held,
	Last,
	Moving,
	Next,
	NoAutoWait,
	type Place,
	Playback,
	type PlaybackEffect,
	type PlaybackEvent,
	Previous,
	Ready,
	Seek,
	SettleAnswered,
	SettleMove,
	type SettleResult,
	type SettleWait,
	Settled,
	ShowFrame,
	type Step,
	Stop,
	Tick,
	TimedOut,
	Transitioning,
	WaitAuto
} from './state.model.ts';

// ---------- 꼴 ----------

/** JSON 값 하나 */
export type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

/** 무대가 그리는 한 장면. 꼴과 뜻의 정본은 stage/ports.ts 의 FrameJson 이다 */
export type FrameJson = { move: number; stop: number; t: number; time: number; transition: { from: number; t: number } | null };

/** 재생이 받는 사건. tick 은 지금 시각(ms), settled 는 그 이동의 준비됨 결과, autoDue 는 그 이동이 건 대기가 끝난 것이다 */
export type PlaybackEventJson =
	| { next: true }
	| { prev: true }
	| { first: true }
	| { last: true }
	| { seek: number }
	| { tick: number }
	| { settled: number; result: 'ready' | 'cancelled' | 'timeout' | 'failed' }
	| { autoDue: number };

/** 재생이 내는 효과. 무대가 실제로 한다: 그리기, 그 이동의 준비됨 기다리기, ms 뒤 autoDue 넣기, 도착 알리기(정지 자리 번호) */
export type PlaybackEffectJson =
	| { frame: FrameJson }
	| { settle: number }
	| { autoAfter: { move: number; ms: number } }
	| { arrived: number };

/** 정지 자리 하나. at 은 기준 시각(초), dur·autoAfter 는 ms 다 */
export type PlaybackStopJson = { segment: number; at: number; dur: number; autoAfter: number | null; holdUntilArrival?: true };

/** 흐르는 장면 시각. since 때(ms)에 from(초)이고, since 가 null 이면 다음 틱에 때를 잡는다 */
export type FlowJson = { from: number; since: number | null };

/** 지금 자리. settling 은 그 이동의 settle 을 내고 답을 기다리는지다. moving·transitioning 의 start 가 null 이면 다음 틱에 시작한다 */
export type PlaceJson =
	| { kind: 'empty' }
	| { kind: 'held'; stop: number; settling: boolean }
	| { kind: 'dwelling'; stop: number; flow: FlowJson; settling: boolean }
	| { kind: 'moving'; stop: number; start: number | null; flow: FlowJson }
	| { kind: 'transitioning'; stop: number; from: number; start: number | null };

/** 재생의 상태. 무대에게는 뜻 모르는 JSON 이다. now 는 마지막으로 안 시계의 때(ms)다 */
export type PlaybackJson = { stops: PlaybackStopJson[]; move: number; now: number; place: PlaceJson };

// ---------- 읽기 ----------

type JsonObject = { [key: string]: JsonValue };
const isObject = (raw: unknown): raw is JsonObject => typeof raw === 'object' && raw !== null && !Array.isArray(raw);

const wrong = (what: string): never => {
	throw new TypeError(`재생이 읽지 못하는 꼴이다: ${what}`);
};

const must = <T>(value: T | InvalidValue, what: string): T => (value instanceof InvalidValue ? wrong(what) : value);

const objectAt = (raw: unknown, what: string): JsonObject => (isObject(raw) ? raw : wrong(what));

/** timeline 은 모핑의 선언 짝이 있을 때만 후보를 싣는다. 재생 상태에는 기준 그림을 쓰는지만 남긴다. */
const entryFrom = (segment: JsonValue | undefined): FlowOnEntry | FlowOnArrival =>
	isObject(segment) && Array.isArray(segment.morphCandidates) && segment.morphCandidates.length > 0
		? new FlowOnArrival()
		: new FlowOnEntry();

const stopFrom = (raw: unknown, i: number, segments: JsonValue[] | null): Stop => {
	const o = objectAt(raw, `stops[${i}]`);
	const wait = o.autoAfter === null ? new NoAutoWait() : new AutoWait(must(Millis.parse(o.autoAfter), `stops[${i}].autoAfter`));
	const segment = must(SegmentIndex.parse(o.segment), `stops[${i}].segment`);
	if (segments === null && o.holdUntilArrival !== undefined && o.holdUntilArrival !== true) return wrong(`stops[${i}].holdUntilArrival`);
	return new Stop(
		segment,
		must(SceneTime.parse(o.at), `stops[${i}].at`),
		must(Millis.parse(o.dur), `stops[${i}].dur`),
		wait,
		segments !== null ? entryFrom(segments[segment.value]) : o.holdUntilArrival ? new FlowOnArrival() : new FlowOnEntry()
	);
};

/** 펴 놓은 덱은 구간별 후보와 함께, 재생 상태는 정지 자리만 읽는다 */
const deckFrom = (o: JsonObject, segments: JsonValue[] | null, loop: Millis | null = null): Deck => {
	if (!Array.isArray(o.stops)) return wrong('stops 가 배열이 아니다');
	return new Deck(o.stops.map((stop, i) => stopFrom(stop, i, segments)), loop);
};

/** 펴 놓은 덱에서 정지 자리를 읽는다 */
export function readTimeline(raw: JsonValue): Deck {
	const o = objectAt(raw, '덱');
	return deckFrom(o, Array.isArray(o.segments) ? o.segments : []);
}

/** 처음 자리. 정지 자리 번호가 아니거나(정지 자리가 있는 덱에서) 덱 밖이면 부른 쪽의 결함이라 던진다 */
export function readStart(deck: Deck, raw: number): StopIndex {
	const at = StopIndex.parse(raw);
	if (at instanceof InvalidValue || (deck.stops.length > 0 && deck.stopAt(at) === null)) {
		throw new RangeError(`처음 자리가 정지 자리 번호가 아니거나 덱 밖이다: ${raw}`);
	}
	return at;
}

/** 처음 상태의 시각 */
export function readNow(raw: number): Instant {
	const now = Instant.parse(raw);
	if (now instanceof InvalidValue) throw new RangeError(`시각은 유한한 수다: ${raw}`);
	return now;
}

const anchorFrom = (raw: unknown, what: string): Anchor =>
	raw === null ? new AtNextTick() : new Anchored(must(Instant.parse(raw), what));

const flowFrom = (raw: unknown): Flow => {
	const o = objectAt(raw, 'flow');
	return new Flow(must(SceneTime.parse(o.from), 'flow.from'), anchorFrom(o.since, 'flow.since'));
};

const settleFrom = (raw: unknown): SettleWait => {
	if (typeof raw !== 'boolean') return wrong('settling');
	return raw ? new AwaitingSettle() : new SettleAnswered();
};

const PLACE_KINDS: readonly unknown[] = ['empty', 'held', 'dwelling', 'moving', 'transitioning'];

const placeFrom = (raw: unknown, deck: Deck): Place => {
	const o = objectAt(raw, 'place');
	if (!PLACE_KINDS.includes(o.kind)) return wrong(`place.kind: ${String(o.kind)}`);
	if (o.kind === 'empty') return deck.stops.length === 0 ? new Empty() : wrong('정지 자리가 있는데 place 가 empty 다');
	if (deck.stops.length === 0) return wrong('정지 자리가 없는데 place 가 empty 가 아니다');
	const stop = must(StopIndex.parse(o.stop), 'place.stop');
	if (deck.stopAt(stop) === null) return wrong('place.stop 이 덱 밖이다');
	if (o.kind === 'held') return new Held(stop, settleFrom(o.settling));
	if (o.kind === 'dwelling') return new Dwelling(stop, flowFrom(o.flow), settleFrom(o.settling));
	// 가는 중인 자리는 앞 자리에서 떠났다
	if (stop.previous() === null) return wrong('가는 중인 place.stop 이 첫 자리다');
	if (o.kind === 'moving') return new Moving(stop, anchorFrom(o.start, 'place.start'), flowFrom(o.flow));
	if (o.kind === 'transitioning') {
		return new Transitioning(stop, must(SegmentIndex.parse(o.from), 'place.from'), anchorFrom(o.start, 'place.start'));
	}
	return wrong(`place.kind: ${String(o.kind)}`);
};

/** 재생의 상태를 읽는다 */
export function readPlayback(raw: JsonValue, loopMs?: number): Playback {
	const o = objectAt(raw, '상태');
	const loop = loopMs === undefined ? null : must(Millis.parse(loopMs), 'loopMs');
	if (loop?.isZero()) return wrong('loopMs');
	const deck = deckFrom(o, null, loop);
	return new Playback(
		deck,
		must(MoveNumber.parse(o.move), 'move'),
		must(Instant.parse(o.now), 'now'),
		placeFrom(o.place, deck)
	);
}

const RESULTS: Readonly<Record<string, () => SettleResult>> = {
	ready: () => new Ready(),
	cancelled: () => new Cancelled(),
	timeout: () => new TimedOut(),
	failed: () => new Failed()
};

// 객체의 열쇠가 keys 와 꼭 같은지. 사건은 제 열쇠만 가진다(열쇠가 더 있거나 두 사건의 열쇠를 함께 가지면 틀린 꼴이다)
const sameKeys = (o: JsonObject, keys: readonly string[]): boolean => {
	const own = Object.keys(o);
	return own.length === keys.length && keys.every((key) => Object.hasOwn(o, key));
};

/** 사건을 읽는다. 타입을 거치지 않고 올 수 있으므로 꼴을 다시 본다 */
export function readEvent(event: PlaybackEventJson): PlaybackEvent {
	const raw: unknown = event;
	const o = objectAt(raw, '사건이 객체가 아니다');
	if (sameKeys(o, ['next'])) return o.next === true ? new Next() : wrong('next');
	if (sameKeys(o, ['prev'])) return o.prev === true ? new Previous() : wrong('prev');
	if (sameKeys(o, ['first'])) return o.first === true ? new First() : wrong('first');
	if (sameKeys(o, ['last'])) return o.last === true ? new Last() : wrong('last');
	if (sameKeys(o, ['seek'])) return new Seek(must(StopIndex.parse(o.seek), `seek: ${String(o.seek)}`));
	if (sameKeys(o, ['tick'])) return new Tick(must(Instant.parse(o.tick), `tick: ${String(o.tick)}`));
	if (sameKeys(o, ['autoDue'])) return new AutoDue(must(MoveNumber.parse(o.autoDue), `autoDue: ${String(o.autoDue)}`));
	if (sameKeys(o, ['settled', 'result'])) {
		const result = typeof o.result === 'string' && Object.hasOwn(RESULTS, o.result) ? RESULTS[o.result] : undefined;
		if (result === undefined) return wrong(`settled 의 result: ${String(o.result)}`);
		return new Settled(must(MoveNumber.parse(o.settled), `settled: ${String(o.settled)}`), result());
	}
	return wrong(`모르는 사건: ${JSON.stringify(o)}`);
}

/** 키를 읽는다. code 는 물리 키의 이름(event.code), repeat 은 누른 채로 두어 되풀이되는 키인지다 */
export function readKey(key: { code: string; repeat: boolean }): PressedKey | RepeatedKey {
	const raw: unknown = key;
	const o = objectAt(raw, '키가 객체가 아니다');
	const code = must(KeyCode.parse(o.code), 'key.code');
	if (typeof o.repeat !== 'boolean') return wrong('key.repeat');
	return o.repeat ? new RepeatedKey(code) : new PressedKey(code);
}

// ---------- 쓰기 ----------

const anchorJson = (anchor: Anchor): number | null => {
	if (anchor instanceof Anchored) return anchor.clock.value;
	if (anchor instanceof AtNextTick) return null;
	const unreachable: never = anchor;
	return unreachable;
};

const flowJson = (flow: Flow): FlowJson => ({ from: flow.from.seconds, since: anchorJson(flow.anchor) });

const settlingJson = (settle: SettleWait): boolean => {
	if (settle instanceof AwaitingSettle) return true;
	if (settle instanceof SettleAnswered) return false;
	const unreachable: never = settle;
	return unreachable;
};

const placeJson = (place: Place): PlaceJson => {
	if (place instanceof Empty) return { kind: 'empty' };
	if (place instanceof Held) return { kind: 'held', stop: place.stop.value, settling: settlingJson(place.settle) };
	if (place instanceof Dwelling) {
		return { kind: 'dwelling', stop: place.stop.value, flow: flowJson(place.flow), settling: settlingJson(place.settle) };
	}
	if (place instanceof Moving) return { kind: 'moving', stop: place.stop.value, start: anchorJson(place.start), flow: flowJson(place.flow) };
	if (place instanceof Transitioning) {
		return { kind: 'transitioning', stop: place.stop.value, from: place.from.value, start: anchorJson(place.start) };
	}
	const unreachable: never = place;
	return unreachable;
};

const stopJson = (stop: Stop): PlaybackStopJson => ({
	segment: stop.segment.value,
	at: stop.at.seconds,
	dur: stop.dur.value,
	autoAfter: stop.wait instanceof AutoWait ? stop.wait.ms.value : null,
	...(stop.entry instanceof FlowOnArrival ? { holdUntilArrival: true } : {})
});

/** 재생의 상태를 JSON 으로 쓴다 */
export function playbackJson(state: Playback): PlaybackJson {
	return { stops: state.deck.stops.map(stopJson), move: state.move.value, now: state.now.value, place: placeJson(state.place) };
}

const frameJson = (frame: Frame): FrameJson => {
	const transition = frame.transition;
	return {
		move: frame.move.value,
		stop: frame.stop.value,
		t: frame.t.value,
		time: frame.time.seconds,
		transition: transition instanceof FrameTransition ? { from: transition.from.value, t: transition.t.value } : null
	};
};

const effectJson = (effect: PlaybackEffect): PlaybackEffectJson => {
	if (effect instanceof ShowFrame) return { frame: frameJson(effect.frame) };
	if (effect instanceof SettleMove) return { settle: effect.move.value };
	if (effect instanceof WaitAuto) return { autoAfter: { move: effect.move.value, ms: effect.ms.value } };
	if (effect instanceof Arrived) return { arrived: effect.stop.value };
	const unreachable: never = effect;
	return unreachable;
};

/** 사건 하나를 받은 결과를 JSON 으로 쓴다 */
export function stepJson(result: Step): { state: PlaybackJson; effects: PlaybackEffectJson[] } {
	return { state: playbackJson(result.state), effects: result.effects.map(effectJson) };
}

/** 키가 일으킨 사건을 JSON 으로 쓴다 */
export function commandJson(command: Next | Previous | First | Last | null): PlaybackEventJson | null {
	if (command === null) return null;
	if (command instanceof Next) return { next: true };
	if (command instanceof Previous) return { prev: true };
	if (command instanceof First) return { first: true };
	if (command instanceof Last) return { last: true };
	const unreachable: never = command;
	return unreachable;
}
