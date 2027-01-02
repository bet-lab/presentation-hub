// 재생의 상태, 사건, 효과. 상태는 덱의 정지 자리, 지금 이동 번호, 마지막으로 안 시계의 때, 그리고 지금 자리(서 있는지, 가는 중인지)다.
// 자리는 경우마다 클래스다:
// - Empty: 정지 자리가 없는 덱. 어떤 입력에도 효과가 없다.
// - Held: 건너뛰어(이전·처음·끝·seek, 처음 상태) 선 자리. 장면 시각이 그 자리의 기준 시각에 머문다.
// - Dwelling: 앞으로 재생해 도착한 자리. 장면 시각이 계속 흐른다.
// - Moving: 같은 구간 안의 다음 멈춤점으로 가는 중이다.
// - Transitioning: 다음 구간의 도착 화면으로 전환하는 중이다.
import type { Fraction, Instant, Millis, MoveNumber, SceneTime, SegmentIndex, StopIndex } from './millis.values.ts';

// ---------- 덱 ----------

/** 저절로 넘어가기 전 기다리는 시간이 있는 정지 자리의 그 시간 */
export class AutoWait {
	declare private readonly nominal: void;
	constructor(readonly ms: Millis) {}
}

/** 저절로 넘어가지 않는 정지 자리 */
export class NoAutoWait {
	declare private readonly nominal: void;
}

/** 구간에 들어오는 첫 틱부터 장면 시각을 흘린다 */
export class FlowOnEntry {
	declare private readonly nominal: void;
}

/** 기준 그림으로 전환하는 동안에는 시각을 세우고 도착부터 흘린다 */
export class FlowOnArrival {
	declare private readonly nominal: void;
}

/** 정지 자리 하나. at 은 기준 시각, dur 는 앞 자리에서 여기까지의 이동 시간이다 */
export class Stop {
	declare private readonly nominal: void;
	constructor(
		readonly segment: SegmentIndex,
		readonly at: SceneTime,
		readonly dur: Millis,
		readonly wait: AutoWait | NoAutoWait,
		readonly entry: FlowOnEntry | FlowOnArrival
	) {}
}

/** 덱의 정지 자리들. 덱 차례다 */
export class Deck {
	declare private readonly nominal: void;
	constructor(
		readonly stops: readonly Stop[],
		/** 이번 발표에서만 쓰는 기본 표시 시간. 일반 발표에는 없다. */
		readonly loop: Millis | null = null
	) {}

	/** 그 번호의 정지 자리. 덱 밖이면 null 이다 */
	stopAt(index: StopIndex): Stop | null {
		return this.stops[index.value] ?? null;
	}

	/** 그 번호의 정지 자리. 덱 밖이면 부른 쪽의 결함이라 던진다 */
	mustStopAt(index: StopIndex): Stop {
		const stop = this.stopAt(index);
		if (stop === null) throw new RangeError(`정지 자리 번호가 덱 밖이다: ${index.value}`);
		return stop;
	}
}

// ---------- 시계 ----------

/** 시계의 때를 잡았다 */
export class Anchored {
	declare private readonly nominal: void;
	constructor(readonly clock: Instant) {}
}

/** 다음 틱이 오면 그 때를 잡는다. 다음을 누른 순간에는 시계를 모르므로, 이동과 흐름은 그 뒤 처음 온 틱에서 시작한다 */
export class AtNextTick {
	declare private readonly nominal: void;
}

export type Anchor = Anchored | AtNextTick;

/** 흐르는 장면 시각. anchor 때에 from 이고, 그 뒤 실제 경과만큼 흐른다 */
export class Flow {
	declare private readonly nominal: void;
	constructor(
		readonly from: SceneTime,
		readonly anchor: Anchor
	) {}
}

// ---------- 준비됨 ----------

/** 그 이동의 settle 효과를 냈고 답(settled)을 기다린다 */
export class AwaitingSettle {
	declare private readonly nominal: void;
}

/** 그 이동의 답을 받았다. 같은 번호의 답이 다시 와도 받지 않는다 */
export class SettleAnswered {
	declare private readonly nominal: void;
}

export type SettleWait = AwaitingSettle | SettleAnswered;

// ---------- 자리 ----------

/** 정지 자리가 없는 덱 */
export class Empty {
	declare private readonly nominal: void;
}

/** 건너뛰어 선 자리. 장면 시각은 그 자리의 기준 시각에 머문다 */
export class Held {
	declare private readonly nominal: void;
	constructor(
		readonly stop: StopIndex,
		readonly settle: SettleWait
	) {}
}

/** 앞으로 재생해 도착한 자리. 장면 시각은 flow 대로 흐른다 */
export class Dwelling {
	declare private readonly nominal: void;
	constructor(
		readonly stop: StopIndex,
		readonly flow: Flow,
		readonly settle: SettleWait
	) {}
}

/** 같은 구간 안에서 stop 으로 가는 중이다. 떠난 자리는 stop 의 앞 자리다. start 는 이동이 시작한 때다 */
export class Moving {
	declare private readonly nominal: void;
	constructor(
		readonly stop: StopIndex,
		readonly start: Anchor,
		readonly flow: Flow
	) {}
}

/** 구간 from 에서 다음 구간의 도착 화면 stop 으로 전환하는 중이다. start 는 전환을 시작한 때다 */
export class Transitioning {
	declare private readonly nominal: void;
	constructor(
		readonly stop: StopIndex,
		readonly from: SegmentIndex,
		readonly start: Anchor
	) {}
}

export type Place = Empty | Held | Dwelling | Moving | Transitioning;

/** 재생의 상태. now 는 마지막으로 안 시계의 때다(처음 상태의 시각이나 마지막 틱) */
export class Playback {
	declare private readonly nominal: void;
	constructor(
		readonly deck: Deck,
		readonly move: MoveNumber,
		readonly now: Instant,
		readonly place: Place
	) {}
}

// ---------- 사건 ----------

export class Next {
	declare private readonly nominal: void;
}
export class Previous {
	declare private readonly nominal: void;
}
export class First {
	declare private readonly nominal: void;
}
export class Last {
	declare private readonly nominal: void;
}
/** 그 번호의 정지 자리로 건너뛴다. 덱 밖의 번호면 효과가 없다 */
export class Seek {
	declare private readonly nominal: void;
	constructor(readonly stop: StopIndex) {}
}
/** 시계의 지금 때 */
export class Tick {
	declare private readonly nominal: void;
	constructor(readonly now: Instant) {}
}

/** 준비됨의 결과 넷. 무대의 settle 이 돌려준다 */
export class Ready {
	declare private readonly nominal: void;
}
export class Cancelled {
	declare private readonly nominal: void;
}
export class TimedOut {
	declare private readonly nominal: void;
}
export class Failed {
	declare private readonly nominal: void;
}
export type SettleResult = Ready | Cancelled | TimedOut | Failed;

/** 그 이동의 준비됨이 끝났다 */
export class Settled {
	declare private readonly nominal: void;
	constructor(
		readonly move: MoveNumber,
		readonly result: SettleResult
	) {}
}

/** 그 이동이 건 자동 진행 대기가 끝났다 */
export class AutoDue {
	declare private readonly nominal: void;
	constructor(readonly move: MoveNumber) {}
}

export type PlaybackEvent = Next | Previous | First | Last | Seek | Tick | Settled | AutoDue;

// ---------- 효과 ----------

/** 프레임의 전환. from 은 나가는 구간이고 t 는 전환이 시간으로 지난 정도다 */
export class FrameTransition {
	declare private readonly nominal: void;
	constructor(
		readonly from: SegmentIndex,
		readonly t: Fraction
	) {}
}

/** 전환이 없는 프레임(구간 안의 이동, 건너뛰기) */
export class NoFrameTransition {
	declare private readonly nominal: void;
}

/** 무대가 그릴 한 장면. stop 으로 가는 이동이 t 만큼 왔고 장면 시각은 time 이다 */
export class Frame {
	declare private readonly nominal: void;
	constructor(
		readonly move: MoveNumber,
		readonly stop: StopIndex,
		readonly t: Fraction,
		readonly time: SceneTime,
		readonly transition: FrameTransition | NoFrameTransition
	) {}
}

/** 그린다 */
export class ShowFrame {
	declare private readonly nominal: void;
	constructor(readonly frame: Frame) {}
}

/** 그 이동의 준비됨을 기다려 settled 사건으로 돌려준다 */
export class SettleMove {
	declare private readonly nominal: void;
	constructor(readonly move: MoveNumber) {}
}

/** ms 뒤에 autoDue 사건을 넣는다 */
export class WaitAuto {
	declare private readonly nominal: void;
	constructor(
		readonly move: MoveNumber,
		readonly ms: Millis
	) {}
}

/** 그 정지 자리에 도착했다(그 이동의 준비됨이 끝났다) */
export class Arrived {
	declare private readonly nominal: void;
	constructor(readonly stop: StopIndex) {}
}

export type PlaybackEffect = ShowFrame | SettleMove | WaitAuto | Arrived;

/** 사건 하나를 받은 결과 */
export class Step {
	declare private readonly nominal: void;
	constructor(
		readonly state: Playback,
		readonly effects: readonly PlaybackEffect[]
	) {}
}
