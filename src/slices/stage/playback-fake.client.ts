import type { FrameJson, KeyCommand, PlaybackEffectJson, PlaybackEventJson, PlaybackInitial, PlaybackStep, TimelineJson } from './ports.ts';

// 재생의 가짜. 무대의 시험(deck-player*.test.ts)이 배선이 넘기는 재생의 세 함수 대신 쓴다. 시험만 부른다. 시험 틀(vitest)도 문서도
// 부르지 않아, 실제 재생과 같은 사건 열을 넣어 낸 프레임을 견주는 계약 시험도 이 파일을 그대로 읽는다.

/** 재생의 가짜와 그것이 받은 것 */
export type FakePlayback = {
	initialPlayback: PlaybackInitial;
	stepPlayback: PlaybackStep;
	keyCommand: KeyCommand;
	/** 처음 상태를 만든 부름(처음 자리와 그때의 시각) */
	starts: { at: number; now: number }[];
	/** 넣은 사건, 넣은 차례 */
	events: PlaybackEventJson[];
	/** 낸 프레임, 낸 차례 */
	frames: FrameJson[];
};

const KEY_EVENTS: Readonly<Record<string, PlaybackEventJson>> = {
	ArrowRight: { next: true },
	ArrowDown: { next: true },
	Space: { next: true },
	PageDown: { next: true },
	ArrowLeft: { prev: true },
	ArrowUp: { prev: true },
	PageUp: { prev: true },
	Home: { first: true },
	End: { last: true }
};

/** 흐르는 장면 시각: 출발 시각(초)과 때를 잡은 시계(ms). 아직 때를 잡지 않았으면(다음 tick 에 잡는다) anchor 가 null 이다 */
type Flow = { readonly from: number; readonly anchor: number | null };
/**
 * 서 있거나 가는 자리. 건너뛰어 섬, 같은 구간 안에서 가는 중(이동이 시작한 때와 이어 흐르는 시각), 구간을 넘어 가는 중(떠난 구간과
 * 이동이 시작한 때. 시각은 가는 자리의 기준 시각에서 그때부터 흐른다), 앞으로 가서 닿아 머묾(흐르는 시각)
 */
type Place =
	| { readonly kind: 'held' }
	| { readonly kind: 'moving'; readonly start: number | null; readonly flow: Flow }
	| { readonly kind: 'crossing'; readonly from: number; readonly start: number | null }
	| { readonly kind: 'dwelling'; readonly flow: Flow };

const HELD: Place = { kind: 'held' };
const timeAt = (flow: Flow, now: number): number => (flow.anchor === null ? flow.from : flow.from + Math.max(0, now - flow.anchor) / 1000);
const anchored = (flow: Flow, now: number): Flow => (flow.anchor === null ? { from: flow.from, anchor: now } : flow);

/**
 * 재생의 가짜. 상태는 가짜 안에 두고, 무대에 건네는 상태는 덱마다의 번호다(지난 덱의 상태를 넘기면 던진다).
 * - 건너뛰기(seek·first·last·prev)는 이동 번호를 올리고 그 자리의 기준 화면(t = 1, 기준 시각, 전환 없음), settle, 그 자리에 대기가 있으면
 *   autoAfter 를 낸다. 앞 자리가 없으면(prev) 효과가 없다. 가는 중의 prev 는 떠난 자리로 간다.
 * - flowing 이 아니면 다음(next·autoDue)은 다음 자리에 바로 닿는다(건너뛰기와 같은 효과). tick 은 효과가 없다. 실제 재생에는 없는
 *   길이고, 앞으로 가는 사건이 기준 화면을 바로 낼 때의 무대를 보는 데 쓴다.
 * - flowing 이면 다음은 실제 재생과 같은 프레임(stop·t·time·전환)을 낸다. 그 자리의 dur 동안 가며 첫 프레임은 t = 0 이고, 다음 tick 에
 *   때를 잡아 tick 마다 t 를 올린다(구간이 바뀌면 전환을 싣는다). 닿으면 t = 1 의 프레임과 settle·autoAfter 를 내고, 그 뒤로는 tick 마다
 *   시각만 흐르는 프레임(같은 번호, t = 1)을 낸다. dur 가 0 이면 첫 프레임에 닿는다.
 *   장면 시각: 건너뛰어 선 자리에서 같은 구간의 다음으로 가면 떠나는 자리의 기준 시각에서 흐르기 시작하고(다음 tick 부터), 흐르던
 *   자리(가는 중, 머묾)에서 같은 구간의 다음으로 가면 흐르던 시각을 잇는다. 구간을 넘으면 가는 자리의 기준 시각에서 다시 출발한다.
 *   가는 중의 다음은 지금 이동을 끝낸 것으로 보고 다음 이동을 시작하거나, 다음 자리가 없으면 같은 번호로 닿는다.
 * - settled 는 기다리는 이동의 것이면 받고, ready 면 arrived 다. 다음 자리가 없는 다음은 효과가 없다.
 */
export function fakePlayback(o: { flowing?: boolean } = {}): FakePlayback {
	const starts: FakePlayback['starts'] = [];
	const events: PlaybackEventJson[] = [];
	const frames: FrameJson[] = [];
	let deck: TimelineJson | null = null;
	let session = 0;
	let move = 0;
	let stop = 0;
	/** 마지막으로 받은 tick 의 시각. 건너뛰어 선 자리에서는 tick 을 받아도 바꾸지 않는다(실제 재생과 같다) */
	let now = 0;
	let place: Place = HELD;
	let awaiting: number | null = null;
	const stopOf = (index: number): TimelineJson['stops'][number] | null => deck?.stops[index] ?? null;
	/** 두 기준 그림을 쓰는 전환은 도착까지 첫 시각을 유지한다. */
	const crossingFlow = (start: number | null, current: number | null): Flow => {
		const to = stopOf(stop);
		if (!to) throw new Error('시험의 결함: 덱 밖의 자리');
		return { from: to.at, anchor: deck?.segments[to.segment]?.morphCandidates.length ? current : start };
	};
	const frame = (json: FrameJson): PlaybackEffectJson => {
		frames.push(json);
		return { frame: json };
	};
	const arrival = (index: number, time: number): PlaybackEffectJson[] => {
		const at = stopOf(index);
		if (at === null) throw new Error('시험의 결함: 덱 밖의 자리');
		awaiting = move;
		return [
			frame({ move, stop: index, t: 1, time, transition: null }),
			{ settle: move },
			...(at.autoAfter === null ? [] : [{ autoAfter: { move, ms: at.autoAfter } }])
		];
	};
	const skipTo = (index: number): PlaybackEffectJson[] => {
		const at = stopOf(index);
		if (at === null) return [];
		move += 1;
		stop = index;
		place = HELD;
		return arrival(index, at.at);
	};
	/** from 에서 다음 자리로 가는 이동을 시작한다. flow 는 from 에서 흐르던 장면 시각이다 */
	const startNext = (from: number, flow: Flow): PlaybackEffectJson[] => {
		const to = stopOf(from + 1);
		const here = stopOf(from);
		if (to === null || here === null) return [];
		move += 1;
		stop = from + 1;
		if (o.flowing !== true) {
			place = HELD;
			return arrival(stop, to.at);
		}
		const crossing = to.segment !== here.segment;
		const next: Flow = crossing ? { from: to.at, anchor: null } : flow;
		if (to.dur === 0) {
			place = { kind: 'dwelling', flow: next };
			return arrival(stop, timeAt(next, now));
		}
		place = crossing ? { kind: 'crossing', from: here.segment, start: null } : { kind: 'moving', start: null, flow: next };
		return [frame({ move, stop, t: 0, time: timeAt(next, now), transition: crossing ? { from: here.segment, t: 0 } : null })];
	};
	const tick = (clock: number): PlaybackEffectJson[] => {
		if (place.kind === 'held') return [];
		now = Math.max(now, clock);
		const to = stopOf(stop);
		if (to === null) return [];
		if (place.kind === 'dwelling') {
			const flow = anchored(place.flow, now);
			place = { kind: 'dwelling', flow };
			return [frame({ move, stop, t: 1, time: timeAt(flow, now), transition: null })];
		}
		const start = place.start ?? now;
		const t = Math.min(1, Math.max(0, now - start) / to.dur);
		const flow = place.kind === 'moving' ? anchored(place.flow, now) : crossingFlow(start, now);
		if (t === 1) {
			place = { kind: 'dwelling', flow };
			return arrival(stop, timeAt(flow, now));
		}
		const transition = place.kind === 'crossing' ? { from: place.from, t } : null;
		place = place.kind === 'moving' ? { kind: 'moving', start, flow } : { kind: 'crossing', from: place.from, start };
		return [frame({ move, stop, t, time: timeAt(flow, now), transition })];
	};
	const next = (): PlaybackEffectJson[] => {
		if (place.kind === 'held') return startNext(stop, { from: stopOf(stop)?.at ?? 0, anchor: null });
		if (place.kind === 'dwelling') return startNext(stop, place.flow);
		// 가는 중의 다음: 지금 이동을 끝낸 것으로 보고 다음 이동을 시작한다. 다음 자리가 없으면 같은 번호로 닿는다
		const flow = place.kind === 'moving' ? place.flow : crossingFlow(place.start, null);
		if (stopOf(stop + 1) !== null) return startNext(stop, flow);
		place = { kind: 'dwelling', flow };
		return arrival(stop, timeAt(flow, now));
	};
	const step = (event: PlaybackEventJson): PlaybackEffectJson[] => {
		if ('tick' in event) return tick(event.tick);
		if ('seek' in event) return skipTo(event.seek);
		if ('first' in event) return skipTo(0);
		if ('last' in event) return skipTo((deck?.stops.length ?? 1) - 1);
		if ('prev' in event) return stop === 0 ? [] : skipTo(stop - 1);
		if ('settled' in event) {
			if (event.settled !== move || awaiting !== move) return [];
			awaiting = null;
			return event.result === 'ready' ? [{ arrived: stop }] : [];
		}
		const going = place.kind === 'moving' || place.kind === 'crossing';
		if ('autoDue' in event && (event.autoDue !== move || going)) return [];
		return next();
	};
	return {
		starts,
		events,
		frames,
		initialPlayback: (timeline, at, clock) => {
			if (at >= timeline.stops.length) throw new RangeError('시험의 결함: 덱 밖의 처음 자리');
			starts.push({ at, now: clock });
			deck = timeline;
			session += 1;
			move = 0;
			stop = at;
			now = clock;
			place = HELD;
			awaiting = null;
			return session;
		},
		stepPlayback: (state, event) => {
			if (state !== session) throw new Error('지난 덱의 재생 상태를 받았다');
			events.push(event);
			return { state: session, effects: step(event) };
		},
		keyCommand: (key) => (key.repeat ? null : (KEY_EVENTS[key.code] ?? null))
	};
}
