import type { Motions } from './animations.client.ts';
import { createAudience, type Audience, type Unseen } from './audience.client.ts';
import { createAutoWait } from './auto-wait.client.ts';
import type { LogicalCanvas } from './canvas.values.ts';
import type { DeckWatch } from './capture.client.ts';
import { Detail, StopIndex, type FontTimeout } from './deck.values.ts';
import { InvalidValue, type Mode } from './scene-input.values.ts';
import { stopAt } from './deck.decide.ts';
import {
	DeckFileProblem,
	PlanRejected,
	PlayerFault,
	type DeckMessage,
	type DeckPlan,
	type KeyPress,
	type ThemeChange
} from './deck.model.ts';
import { readExpanderInput, readPlan, readRejected } from './deck-plan.wire.ts';
import type { StageEffects } from './effects.client.ts';
import type { FrameTiming } from './frame-timing.client.ts';
import { Transition } from './segment.model.ts';
import { readFrame } from './frame.wire.ts';
import { playKey } from './input.client.ts';
import { deckRejectedJson, errorMessage, noticeJson, previewStamp, stopFailedJson, stopJson, type MissingValueJson, type PlayerReplyJson } from './message.wire.ts';
import type { ViewSource } from './mount.client.ts';
import { createMoveDrawing, type Job, type Move, type MoveDirection, type Showing } from './move-drawing.client.ts';
import { settleFailureText } from './place.client.ts';
import { createPreviewDrawing } from './preview.client.ts';
import { courseOf, placeAt, previewTimeline, restAt, settledPlace, type PreviewCourse } from './preview-run.client.ts';
import type { ElementCommandJson, ElementStateJson } from './element-tool.wire.ts';
import type { LayoutCommandJson } from './free-layout.wire.ts';
import { objectStage, type ObjectStage } from './object.client.ts';
import type { ObjectSpot } from './object-picker.client.ts';
import type { ObjectQueryJson } from './object.wire.ts';
import type { PreviewPlay, PreviewRequest } from './preview.model.ts';
import type { Readiness } from './ready.client.ts';
import { SettleFailed, SettleTimedOut } from './ready.model.ts';
import { settledJson } from './ready.wire.ts';
import type {
	Ease,
	ExpandDeck,
	FrameJson,
	KeyCommand,
	MoveProgress,
	PlaybackEventJson,
	PlaybackInitial,
	PlaybackJson,
	PlaybackStep,
	SceneMetaListJson,
	TimelineJson
} from './ports.ts';

// 덱 길의 재생 구동. deck 을 펴서 재생(배선이 넘긴 playback 의 함수)을 시작하고, 재생이 낸 효과를 실행한다. 키·테마·시계·준비됨의
// 결과·자동 진행의 대기는 모두 재생의 사건으로 넣는다. 무엇을 그리고 언제 답할지는 재생이 정하고, 이 파일은 그 효과를 이동 그리기
// (move-drawing.client.ts)와 답으로 옮긴다.
// - frame: 그 프레임을 이동 그리기에 넘긴다. 이동 번호가 바뀌면 새 이동을 시작하게 한다(앞 이동의 일은 그만둔다).
// - settle: 그 이동의 준비됨을 기다리게 하고, 끝나면 그 결과를 재생에 넣는다. 시간 넘김과 실패는 그 자리로 stop-failed 를 답한다.
//   취소(더 새 이동이 왔다)는 답하지 않고 재생에도 넣지 않는다.
// - autoAfter: 그 ms 뒤에 autoDue 를 넣는다. 새 이동, 새 deck, 닫기가 그 대기를 푼다. 화면을 찍는 문서(advances 가 false)는 걸지 않는다.
// - arrived: 그 자리로 stop 을 답한다. 허브에 가는 stop 은 이것뿐이다.
// 재생이 프레임을 내며 앞으로 가는 동안(다음 키, 자동 진행, 그 뒤의 tick)에는 문서가 보이는 동안 프레임마다 tick 을 넣는다. 건너뛰어
// 서면 tick 을 멈춘다. 문서가 숨으면 tick 을 멈추고, 다시 보이면 가던 자리로 건너뛴다(숨은 동안의 시간은 넣지 않는다).
// 일의 번호와 그만두기(begin)와 준비됨은 플레이어가 가진다.
// 덱과 이동에 생긴 일(열었다, 새 이동, 화면을 두었다, 닿았다, 준비되지 못했다, 내렸다)은 허브에 보내는 답과 따로 watch 로도 알린다.
// 캡처 창구(capture.client.ts)와 부모 창이 없는 발표·캡처 문서가 그것으로 안다.

export type DeckPlayerOptions = {
	timing?: FrameTiming;
	root: HTMLElement;
	view: ViewSource;
	resolver: (ref: string) => string;
	importChunk(url: string): Promise<unknown>;
	styleLoaded(link: HTMLLinkElement): Promise<void>;
	fontLoaded(link: HTMLLinkElement, url: string): Promise<void>;
	dropFonts(link: HTMLLinkElement, urls: readonly string[]): void;
	effects: StageEffects;
	fontTimeout: FontTimeout;
	motions(root: HTMLElement): Motions;
	expandDeck: ExpandDeck;
	moveProgress: MoveProgress;
	ease: Ease;
	initialPlayback: PlaybackInitial;
	stepPlayback: PlaybackStep;
	keyCommand: KeyCommand;
	/** 장면에 줄 mode. 문서의 모드가 정한다 */
	sceneMode: Mode;
	onlyCurrent?: boolean;
	/** 재생이 낸 자동 진행 대기를 건다. 화면을 찍는 문서는 걸지 않아 청한 자리에 그대로 선다 */
	advances: boolean;
	/** 그리지 못한 자리 뒤의 다음과 이전을 청중이 보는 자리에서 다시 센다(audience.client.ts). 발표 문서만 그렇게 한다 */
	retries: boolean;
	readiness: Readiness;
	/** 새 일을 시작한다. 앞 일을 그만두게 하고(앞 이동의 settle 도 취소한다) 새 일을 돌려준다 */
	begin(): Job;
	reply(message: PlayerReplyJson): void;
	/** 덱과 이동에 생긴 일을 알린다(답과 같은 차례에, 그 답 바로 뒤에) */
	watch: DeckWatch;
	/** load 길이 올린 장면을 거둔다. 덱의 구간을 화면에 올리는 그때 부른다 */
	release(): void;
};

/**
 * 지금 덱에서 선 자리: 마지막으로 그린 프레임의 정지 자리(가는 중이면 가는 자리)와 그 시각(초), 덱의 정지 자리 수, 그 자리의 구간 번호(0부터).
 * seen 은 청중이 보는 자리이고, unseen 은 그림이 나오지 않은 자리다. seenSegment 는 청중이 보는 자리의 구간 번호(0부터), seenBeat 는
 * 그 구간 안의 몇째 자리인지(0 은 도착, k 는 k 번째 멈춤점), seenId 는 그 구간의 id, seenProgress 는 그 자리의 진행도다
 */
export type DeckPosition = {
	readonly at: number; readonly total: number; readonly time: number; readonly segment: number;
	readonly seen: number; readonly unseen: Unseen | null;
	readonly seenSegment: number; readonly seenPage?: number; readonly seenBeat: number;
	readonly seenId: string; readonly seenProgress: number;
	/** 전환을 그리고 있는 동안에만 나가는 구간의 마지막 정지 자리 */
	readonly transitionFrom?: number;
};

/** 덱 안의 한 자리. 덱이 바뀌어도 알아보도록 번호 대신 구간의 id 와 진행도로 적는다 */
export type DeckPlace = { readonly segment: string; readonly progress: number };

/** 펴 놓은 덱에서 그 구간의 자리 가운데 진행도가 가장 가까운 자리의 번호 */
function findPlace({ segments, stops }: TimelineJson, { segment, progress }: DeckPlace): number | null {
	const [nearest] = stops.flatMap((stop, at) => segments[stop.segment]?.id === segment ? [{ at, far: Math.abs(stop.progress - progress) }] : [])
		.toSorted((a, b) => a.far - b.far);
	return nearest?.at ?? null;
}

export type DeckPlayer = {
	preview(request: PreviewRequest): void;
	previewSource(load: number): Showing | null;
	/** 편집기가 그리던 덱에서 구간 하나를 발표처럼 이어서 보인다. 끝까지 가거나 다음 preview 가 오면 그친다 */
	play(request: PreviewPlay): void;
	layoutTool(command: LayoutCommandJson): Promise<boolean>;
	/** 편집기가 무대의 요소를 고르고 재는 명령. 답하지 않을 명령이면 null 이다 */
	elementTool(command: ElementCommandJson): Promise<ElementStateJson | null>;
	/** 편집기가 물은 정지 화면과 그 안의 점. 그 그림이 이제 없으면 null 이다 */
	objectSpot(query: ObjectQueryJson): ObjectSpot | null;
	/** 발표 화면에 지금 선 구간. 이동하거나 장면 시각이 흐르는 동안에는 그림이 바뀌고 있으므로 null 이다 */
	standing(): ObjectStage | null;
	/** 켜 둔 동안 닿은 자리의 그림을 세워 두고 저절로 넘기지 않는다. 끄면 멈춘 시각에서 이어 흐른다 */
	freeze(on: boolean): void;
	/** 화면을 가리거나 요청을 적는 동안 freeze 처럼 세워 둔다. 풀면 이어 흐르고, 자동 진행의 대기는 처음부터 다시 센다(풀자마자 넘어가지 않게) */
	cover(on: boolean): void;
	/** 확대한 동안 자동 진행의 대기만 멈춘다. 그림은 이어 움직이고, 풀면 남은 시간만 더 기다린다 */
	pause(on: boolean): void;
	/** 자동 반복의 시간과 일시정지. 종료하면 진행 중인 이동의 대기도 거둔다. */
	loop(ms: number | null, paused: boolean): void;
	/** 지금 덱의 캔버스. 연 덱이 없으면 null 이다 */
	canvas(): LogicalCanvas | null;
	/**
	 * 새 deck. 번호는 플레이어가 이미 보았다. 처음 자리가 덱 밖이면 거절한다(허브가 보낸 deck). outside 가 first 면 거절하지 않고
	 * 첫 자리에서 연다(주소의 해시로 받은 자리). place 가 있으면 그 구간에서 연다. 그사이 덱이 바뀌어 번호가 밀렸을 수 있다
	 */
	open(message: DeckMessage, outside?: 'reject' | 'first', place?: DeckPlace | null): void;
	/** 허브가 넘긴 키나 발표 문서의 키. 재생의 사건으로 읽어 넣는다 */
	key(press: KeyPress): void;
	/** 다음 자리로 앞으로 간다(다음 키와 같은 사건) */
	next(): void;
	/** 앞 자리의 기준 화면으로 간다(이전 키와 같은 사건) */
	prev(): void;
	/** 덱 안의 자리 at 의 기준 화면으로 건너뛴다. 연 덱이 없거나 덱 밖의 자리면 넣지 않고 false 다 */
	seek(at: number): boolean;
	/** 앞으로 가는 중이면 청중이 보는 자리로 건너뛰어 바로 선다. 전환 가운데의 겹친 그림을 세워 두지 않게 한다 */
	halt(): void;
	/** 지금 덱에서 선 자리. 연 덱이 없으면 null 이다 */
	position(): DeckPosition | null;
	/** 표시 번호에 해당하는 슬라이드의 도착 자리. 덱에 없는 번호면 null 이다 */
	arrival(slide: number): number | null;
	/** 그 구간의 자리 가운데 진행도가 가장 가까운 자리. 구간이 덱에 없으면 null 이다 */
	find(place: DeckPlace): number | null;
	/** 그 구간이 몇 번째 슬라이드인지(1부터). 덱에 없으면 null 이다 */
	slide(segment: string): number | null;
	/** 지금 구간의 화면에서 걸지 못한 덧씌운 값 */
	missing(): readonly MissingValueJson[];
	theme(change: ThemeChange): void;
	/** 지금 덱을 없앤다(load 나 거절이 왔다, 닫는다). tick·자동 진행의 대기·가시성 듣기를 거둔다. 화면은 그대로 둔다 */
	forget(): void;
	/** 올린 구간을 모두 거둔다(load 가 장면을 올린다, 닫는다) */
	clear(): void;
	fit(): void;
};

/**
 * 지금 덱: 가장 큰 seq 의 deck. 그리는 덱(편 덱과 그 JSON, 고른 테마, 마지막 테마 판정), 재생의 상태(뜻 모르는 JSON), 마지막으로 그린
 * 프레임의 정지 자리와 시각(초), 지금 이동과 그것이 끝났는지를 함께 둔다
 */
type Session = {
	readonly showing: Showing;
	state: PlaybackJson;
	place: StopIndex;
	time: number;
	move: Move | null;
	transitionFrom: number | null;
	/** 지금 이동의 준비가 끝났다(실패도). 앞으로 재생해 닿은 자리라면 이제 장면 시각만 흐른다 */
	settled: boolean;
	readonly audience: Audience;
	/** 편집기가 청한 재생. 이때는 덱의 답(stop·transition) 대신 지금 자리를 알린다 */
	readonly run: { readonly request: PreviewPlay; readonly course: PreviewCourse } | null;
};
/** 재생에 넣을 사건 하나와 그것이 속한 덱. resumes 는 숨었던 문서가 다시 보여 가던 자리에 다시 서는 사건이다 */
type Fed = { readonly event: PlaybackEventJson; readonly session: Session; readonly resumes: boolean };

/** 재생 효과를 무대에 연결한다. 계측에는 재생에 이미 넣은 틱의 시각만 넘긴다. */
export function createDeckPlayer(o: DeckPlayerOptions): DeckPlayer {
	let session: Session | null = null;
	/** 재생에 넣을 사건의 줄. 사건을 넣는 사이(효과를 실행하는 중)에 생긴 사건은 그 뒤에 차례로 넣는다 */
	const queue: Fed[] = [];
	let draining = false;
	/** 앞으로 가는 동안이라 프레임마다 tick 을 넣는다 */
	let ticking = false;
	let cancelTick: (() => void) | null = null;
	let loopMs: number | undefined;
	let pausedMove: number | undefined;
	let endedMove: number | undefined;
	let frozen = false;
	let covered = false;
	/** 지금 자리의 자동 진행 대기 */
	const auto = createAutoWait(o.effects);
	/** 확대해 붙들어 둔 대기의 남은 시간. 숨었다 보인 문서가 같은 자리를 다시 그리면 그 자리의 대기가 이어 받는다 */
	let carried: number | null = null;
	/** 재생이 마지막으로 받은 때와, 세워 두느라 재생에 알리지 않은 시간 */
	let clocked = 0;
	let away = 0;
	const clock = (): number => (clocked = o.effects.now() - away);
	/** 일시정지는 이동 중에도 바로 멈춘다. 멈춘 채 직접 넘기면 새 이동은 도착까지 보여 준다. */
	const resting = (): boolean => {
		if (session === null) return false;
		if (pausedMove !== undefined) return session.move?.number === pausedMove || session.settled;
		return (frozen || covered) && session.settled;
	};
	/** 세워 둔 이동. 장면 시각과 CSS 움직임이 함께 멈춰 있다 */
	let rested: Move | null = null;
	/** 지금 이동을 세울 때면 세우고, 풀 때면 멈춘 데서 잇는다. 그사이 시작한 새 이동은 움직임을 스스로 맞춘다 */
	const rest = (): void => {
		const move = resting() ? session?.move ?? null : null;
		if (move === rested) return;
		if (rested !== null) {
			away = o.effects.now() - clocked;
			if (rested === session?.move) rested.rest(false);
		}
		move?.rest(true);
		rested = move;
	};
	let stopListening: (() => void) | null = null;

	/**
	 * 끝 답(stop·stop-failed)을 보낸다. 그 답 바로 앞에 지금 고른 테마의 판정이 낸 알림을 보낸다(답마다). 판정이 아직 없거나 다른 테마의
	 * 판정이면 보낼 알림이 없다. 덱을 내리는 실패(fatal)의 답은 이 길로 보내지 않는다
	 */
	const answer = (showing: Showing, reply: PlayerReplyJson): void => {
		if (session?.run) return;
		const verdict = showing.verdict;
		if (verdict !== null && verdict.chosen.is(showing.chosen)) {
			for (const notice of verdict.notices) o.reply(noticeJson(showing.message.seq, notice));
		}
		o.reply(reply);
	};

	/** 가는 자리의 그림이 나오기 시작했다 */
	const appeared = (current: Session): void => {
		if (current.audience.appeared()) o.watch.appeared();
	};

	const drawing = createMoveDrawing({
		timing: o.timing,
		root: o.root,
		view: o.view,
		resolver: o.resolver,
		importChunk: (url) => o.importChunk(url),
		styleLoaded: (link) => o.styleLoaded(link),
		fontLoaded: (link, url) => o.fontLoaded(link, url),
		dropFonts: (link, urls) => o.dropFonts(link, urls),
		effects: o.effects,
		fontTimeout: o.fontTimeout,
		motions: (root) => o.motions(root),
		moveProgress: o.moveProgress,
		ease: o.ease,
		sceneMode: o.sceneMode,
		onlyCurrent: !!o.onlyCurrent,
		readiness: o.readiness,
		begin: () => o.begin(),
		release: () => o.release(),
		transition: (report) => {
			if (session === null) return editing.transition(report);
			if (session.run === null) o.reply(report);
			schedule();
			// 모핑과 그것을 대신한 교차는 도착 그림을 겹쳐 그리기 시작한다. 도착할 구간을 올리지 못했으면 아직 보이지 않는다
			const { move, showing, place } = session;
			const to = stopAt(showing.plan, place)?.segment.value;
			if (move?.morphing && move.number === report.move && to !== undefined && drawing.placed(showing, to) !== undefined) appeared(session);
		},
		// 준비됨의 결과로 답하고 재생에 넣는다. 시간 넘김과 실패는 그 자리로 stop-failed 를 답한다(stop 은 재생이 arrived 를 낼 때
		// 간다. 둘 다 answer 가 알림을 앞에 붙인다). 지난 덱의 결과면 답하지도 넣지도 않는다
		settled: (showing, move, at, outcome, drawn) => {
			const current = session;
			if (current === null) return editing.settled(showing, move, outcome);
			if (current.showing !== showing) return;
			current.settled = true;
			if (drawn) current.audience.arrived();
			else current.audience.failed(drawing.visible());
			const text = settleFailureText(outcome);
			if (text !== null) answer(showing, stopFailedJson(showing.message.seq, at, text));
			if (outcome instanceof SettleFailed || outcome instanceof SettleTimedOut) o.watch.failed(at.value, outcome);
			feed(settledJson(move, outcome), current);
			if (current.run !== null && session === current) carryOn(current, drawn ? null : text);
		},
		placed: (showing, move) => {
			if (session?.showing !== showing) return;
			o.watch.placed(move);
			appeared(session);
		},
		valuesChanged: () => {
			if (session === null) editing.valuesChanged();
		}
	});

	/** 다음 틱과 프레임 간격의 시작점을 함께 거둔다. */
	const stopTicks = (): void => {
		o.timing?.pause();
		cancelTick?.();
		cancelTick = null;
	};

	/**
	 * 앞으로 가는 동안이고 두 기준 화면의 준비가 끝나고 문서가 보이고 세워 두지 않았으면 다음 프레임에 tick 을 넣게 한다. 아니면 청한
	 * 프레임을 거둔다
	 */
	const schedule = (): void => {
		rest();
		if (session === null || !ticking || session.move?.preparing() || o.effects.hidden() || resting()) {
			stopTicks();
			return;
		}
		if (cancelTick !== null) return;
		const target = session;
		cancelTick = o.effects.frame(() => {
			cancelTick = null;
			feed({ tick: clock() }, target);
		});
	};

	/**
	 * 재생과 무대가 어긋났다. 그리던 일을 그만두게 하고 deck-rejected 로 답한 뒤 덱을 없앤다(그 답의 뜻이 「지금 덱은 없어진다」다.
	 * 허브는 그 뒤 이 덱에 키를 보내지 않는다). 알림은 붙이지 않는다. 화면은 그대로 둔다
	 */
	const fatal = (current: Session, text: string): void => {
		if (current.run !== null) return failRun(current, text);
		o.begin();
		o.reply(deckRejectedJson(current.showing.message.seq, text));
		drop();
		o.watch.rejected(new PlayerFault(Detail.of(text)));
	};

	/**
	 * 프레임 효과를 실행한다. 이동 번호가 바뀌면 새 이동을 시작한다(시계를 흐르게 할지와 직전 무대를 보존할지를 가르도록 이동 방향을 넘긴다).
	 * 프레임의 값이 맞지 않으면 덱을 없애고 false 다
	 */
	const runFrame = (current: Session, json: FrameJson, direction: MoveDirection, resumes: boolean, tick?: number): boolean => {
		const frame = readFrame(json);
		if (frame instanceof InvalidValue || stopAt(current.showing.plan, frame.stop) === null) {
			fatal(current, `재생이 낸 프레임의 값이 맞지 않다: ${JSON.stringify(json)}`);
			return false;
		}
		const again = resumes && current.place.value === frame.stop.value;
		current.place = frame.stop;
		current.time = frame.time.seconds;
		// 전환의 from은 구간 번호다. 실제로 그 구간을 떠나는 프레임일 때만 직전 자리를 연결한다.
		const previous = frame.stop.value - 1;
		current.transitionFrom = frame.transition instanceof Transition &&
			current.showing.plan.stops[previous]?.segment.value === frame.transition.from.value ? previous : null;
		let move = current.move;
		// 마지막 자리로 가다가 다음을 누르면 같은 이동 번호로 전환 없는 프레임이 온다.
		// 도착 그림은 새 작업 신호로 그려 준비 중이던 요청·합성·늦은 거절을 모두 끊는다.
		if (move === null || move.number !== json.move || (move.morphing && !(frame.transition instanceof Transition))) {
			const changed = move?.number !== json.move;
			carried = again ? auto.left() ?? carried : null;
			auto.stop();
			move = drawing.begin(current.showing, json.move, direction, frame);
			current.move = move;
			current.settled = false;
			if (changed) {
				if (endedMove !== undefined) endedMove = again ? json.move : undefined;
				current.audience.began(frame.stop.value);
				o.watch.began(json.move, again);
			}
		}
		move.draw(frame, tick);
		if (current.run !== null) {
			const { request, course } = current.run;
			o.reply({ type: 'preview-playing', ...previewStamp(request), place: placeAt(current.showing.timeline, course, json, o.moveProgress) });
		}
		return true;
	};

	/** 편집기가 청한 재생을 잇지 못한다. 그 요청에 까닭을 답하고 그친다 */
	const failRun = (current: Session, message: string): void => {
		o.begin();
		drop();
		if (current.run !== null) o.reply({ type: 'preview-failed', ...previewStamp(current.run.request), message });
	};

	/**
	 * 편집기가 청한 재생이 한 자리에 닿았다. 정해 둔 만큼 머문 뒤 다음으로 가고, 끝이면 그 자리를 알리고 그친다(그림은 그대로 둔다).
	 * problem 은 그 자리를 그리지 못한 까닭이다. 앞 구간을 그리지 못했으면 보일 구간으로 바로 넘어간다
	 */
	const carryOn = (current: Session, problem: string | null): void => {
		if (current.run === null) return;
		const { request, course } = current.run;
		const { timeline } = current.showing;
		const at = current.place.value;
		if (problem !== null && at >= course.first) return failRun(current, problem);
		const rest = problem === null ? restAt(timeline, course, at) : 0;
		if (rest === null) return;
		auto.start(rest, () => {
			if (at < course.last) return feed({ next: true }, current);
			drop();
			o.reply({ type: 'preview-played', ...previewStamp(request), place: settledPlace(course, at) });
		});
	};

	/** 사건 하나를 재생에 넣고 낸 효과를 차례로 실행한다. 그 뒤 tick 을 이어 갈지 정한다 */
	const step = ({ event, session: current, resumes }: Fed): void => {
		let result: ReturnType<PlaybackStep>;
		try {
			result = o.stepPlayback(current.state, event, loopMs);
		} catch (error) {
			fatal(current, `재생이 사건을 받지 못했다: ${errorMessage(error)}`);
			return;
		}
		current.state = result.state;
		const direction: MoveDirection = loopMs !== undefined || 'next' in event || 'autoDue' in event || 'tick' in event
			? 'forward' : 'prev' in event ? 'previous' : resumes ? 'resume' : 'jump';
		let drew = false;
		for (const effect of result.effects) {
			if (session !== current) return;
			if ('frame' in effect) {
				if (!runFrame(current, effect.frame, direction, resumes, 'tick' in event ? event.tick : undefined)) return;
				drew = true;
			} else if ('settle' in effect) {
				const move = current.move;
				if (move === null || move.number !== effect.settle) continue;
				move.settle();
			} else if ('autoAfter' in effect) {
				auto.stop();
				if (!o.advances || effect.autoAfter.move === endedMove) continue;
				if (current.run !== null && restAt(current.showing.timeline, current.run.course, current.place.value) !== null) continue;
				const { move, ms } = effect.autoAfter;
				auto.start(ms, () => feed({ autoDue: move }, current), carried ?? undefined);
				carried = null;
			} else {
				const at = StopIndex.parse(effect.arrived);
				if (at instanceof InvalidValue) {
					fatal(current, `재생이 낸 닿은 자리가 맞지 않다: ${JSON.stringify(effect.arrived)}`);
					return;
				}
				answer(current.showing, stopJson(current.showing.message.seq, at));
				// 도착 직후에도 장면 시각은 흐를 수 있어 standing()으로는 이 그림을 얻지 못한다.
				o.watch.arrived(at.value, objectStage(drawing, current.showing, at.value));
			}
		}
		if (session !== current) return;
		// tick 은 앞으로 가는 동안만 넣는다: 다음·자동 진행이 프레임을 냈거나, tick 이 또 프레임을 냈다. 건너뛰면 멈춘다
		if ('tick' in event) ticking = drew;
		else if (drew) ticking = direction === 'forward';
		schedule();
	};

	/** 사건을 줄에 넣고, 넣는 중이 아니면 줄이 빌 때까지 넣는다. 지난 덱의 사건은 버린다 */
	const feed = (event: PlaybackEventJson, target: Session, resumes = false): void => {
		queue.push({ event, session: target, resumes });
		if (draining) return;
		draining = true;
		try {
			for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
				if (item.session === session) step(item);
			}
		} finally {
			draining = false;
		}
	};

	/** 다음과 이전을 넣는다. 가던 자리를 그리지 못했으면 청중이 보는 자리에 다시 선 뒤 넣는다 */
	const turn = (event: PlaybackEventJson, current: Session): void => {
		const way = 'next' in event ? 'next' : 'prev' in event ? 'prev' : null;
		const around = way === null || !o.retries ? null : current.audience.reroute(way);
		if (around !== null) feed({ seek: around.stand }, current, true);
		if (around === null || around.then) feed(event, current);
	};

	/** 문서가 숨으면 tick 을 멈추고 모핑 작업을 거둔다. 다시 보이면 앞으로 가던 중이었을 때 그 자리로 건너뛴다 */
	const onVisibility = (): void => {
		o.timing?.interrupt();
		if (o.effects.hidden()) {
			stopTicks();
			if (session?.move?.morphing) o.begin();
			return;
		}
		if (session !== null && ticking) feed({ seek: session.place.value }, session, true);
	};

	/** 지금 덱을 없앤다. tick·자동 진행의 대기·가시성 듣기를 거둔다. 화면은 그대로 둔다 */
	const drop = (): void => {
		o.timing?.interrupt();
		session = null;
		ticking = false;
		queue.length = 0;
		stopTicks();
		auto.stop();
		carried = null;
		stopListening?.();
		stopListening = null;
	};

	const forget = (): void => {
		editing.reset();
		drop();
		o.watch.forgotten();
	};

	/** 덱을 열지 못했다. 그 까닭을 deck-rejected 로 답하고 알린다 */
	const reject = (message: DeckMessage, cause: DeckFileProblem | PlayerFault): void => {
		o.reply(deckRejectedJson(message.seq, cause.detail.text));
		o.watch.rejected(cause);
	};

	/** 덱 안의 자리 at 으로 건너뛴다 */
	const seek = (at: number): boolean => {
		const current = session;
		const index = StopIndex.parse(at);
		if (current === null || index instanceof InvalidValue || stopAt(current.showing.plan, index) === null) return false;
		feed({ seek: index.value }, current);
		return true;
	};

	/**
	 * 덱을 편다. deck 메시지의 덱과 장면 메타 목록을 JSON 으로 읽어 받은 그대로 넘긴다. 펴는 함수가 덱 파일에서 찾은 것으로 거절하면
	 * 덱 파일의 문제로, 읽지 못하거나 펴는 함수가 던지거나(장면 메타 목록의 꼴이 틀리다) 편 값을 읽지 못하면 무대의 문제로 거절한다
	 */
	const expand = (message: DeckMessage): { plan: DeckPlan; timeline: TimelineJson; metas: SceneMetaListJson } | DeckFileProblem | PlayerFault => {
		const input = readExpanderInput(message.source.deck, message.source.sceneMetas);
		if (input instanceof PlanRejected) return new PlayerFault(input.detail);
		try {
			const result = o.expandDeck(input.deck, input.scenes);
			if ('errors' in result) return readRejected(result);
			const plan = readPlan(result);
			if (plan instanceof PlanRejected) return new PlayerFault(plan.detail);
			// 진행도 포트에는 받은 JSON 을 그대로 넘긴다
			return { plan, timeline: result, metas: input.scenes };
		} catch (error) {
			return new PlayerFault(Detail.of(`덱을 펴지 못했다: ${errorMessage(error)}`));
		}
	};

	/**
	 * 새 deck: 앞 일을 그만두게 하고 앞 덱을 없앤 뒤, 덱을 펴서 at 과 지금 시각으로 재생을 시작하고 그 자리로 seek 을 넣는다. 펴지 못하거나
	 * 정지 자리가 하나도 없거나 at 이 덱 밖이거나 재생을 시작하지 못하면 deck-rejected 로 답한다(그리던 화면은 그대로 둔다).
	 * outside 가 first 면 덱 밖의 at 을 거절하지 않고 첫 자리에서 연다. wanted 의 구간이 덱에 있으면 at 대신 그 자리에서 연다
	 */
	const open = (message: DeckMessage, outside: 'reject' | 'first' = 'reject', wanted: DeckPlace | null = null): void => {
		o.begin();
		forget();
		const expanded = expand(message);
		if (expanded instanceof DeckFileProblem || expanded instanceof PlayerFault) {
			reject(message, expanded);
			return;
		}
		const { plan, timeline, metas } = expanded;
		if (plan.stops.length === 0) {
			reject(message, new DeckFileProblem(Detail.of('이 덱에는 정지 자리가 하나도 없다'), []));
			return;
		}
		const found = wanted === null ? null : StopIndex.parse(findPlace(timeline, wanted));
		const first = found instanceof StopIndex ? found : message.at;
		const inside = stopAt(plan, first) !== null;
		if (!inside && outside === 'reject') {
			// 허브가 보낸 deck 의 at 이 틀렸다(덱 파일의 문제가 아니다)
			reject(message, new PlayerFault(Detail.of(`at ${message.at.value} 은 이 덱의 정지 자리(0–${plan.stops.length - 1}) 밖이다`)));
			return;
		}
		// 덱 밖의 자리로는 열지 않는다. 첫 자리는 정지 자리가 하나라도 있으면 덱 안이다
		const place = inside ? first : StopIndex.first();
		const at = place.value;
		let state: PlaybackJson;
		try {
			state = o.initialPlayback(timeline, at, clock());
		} catch (error) {
			reject(message, new PlayerFault(Detail.of(`재생을 시작하지 못했다: ${errorMessage(error)}`)));
			return;
		}
		const opened: Session = {
			showing: { message, plan, timeline, metas, chosen: plan.theme, verdict: null },
			state,
			place,
			time: 0,
			move: null, transitionFrom: null,
			settled: false,
			audience: createAudience(at, plan.stops.map((stop) => stop.segment.value), () => o.effects.now()),
			run: null
		};
		session = opened;
		stopListening = o.effects.onVisibilityChange(onVisibility);
		o.watch.opened();
		feed({ seek: at }, opened);
		// 첫 이동을 시작한 뒤에 알려야 그 다음 이동에서 안내를 거둘 수 있다.
		if (session === opened && o.watch.missingScenes) {
			const missing = plan.segments.flatMap(({ scene, index }) =>
				message.scenes.find(scene) ? [] : [{ number: index.value + (timeline.firstPage ?? 1), scene: scene.text }]);
			if (missing.length) o.watch.missingScenes(missing);
		}
	};

	const editing = createPreviewDrawing({ drawing, view: o.view, expand, reply: o.reply, cancel: () => o.begin() });

	/** 편집기의 덱을 다시 펴지 않고 지금 올린 구간에서 이어 간다. 이동의 가운데에서 시작하면 떠난 자리의 그림을 거치지 않는다 */
	const play = (request: PreviewPlay): void => {
		drop();
		const source = editing.hand(request);
		if (source === null) return;
		o.begin();
		const timeline = previewTimeline(source.timeline, request, source.metas);
		const extended = timeline !== source.timeline;
		const plan = extended ? readPlan(timeline) : source.plan;
		if (plan instanceof PlanRejected) {
			o.reply({ type: 'preview-failed', ...previewStamp(request), message: plan.detail.text });
			return;
		}
		const course = courseOf(timeline, request, o.moveProgress);
		const place = course instanceof Detail ? course : StopIndex.parse(course.start);
		if (course instanceof Detail || place instanceof Detail || place instanceof InvalidValue) {
			const message = course instanceof Detail ? course.text : '시작할 자리를 읽지 못했다';
			o.reply({ type: 'preview-failed', ...previewStamp(request), message });
			return;
		}
		const now = clock();
		const started: Session = {
			showing: extended ? { ...source, timeline, plan } : source,
			state: o.initialPlayback(timeline, course.start, now), place, time: 0, move: null, transitionFrom: null, settled: false,
			audience: createAudience(course.start, plan.stops.map((stop) => stop.segment.value), () => o.effects.now()),
			run: { request, course: extended ? { ...course, endProgress: timeline.stops[course.last].progress } : course }
		};
		session = started;
		stopListening = o.effects.onVisibilityChange(onVisibility);
		if (!course.ahead) return feed({ seek: course.start }, started);
		// 떠난 때를 지금으로 잡아 두고 시계를 이미 지난 만큼 앞세운다. 첫 그림이 곧 멈췄던 자리다
		for (const event of [{ next: true }, { tick: now }] satisfies PlaybackEventJson[]) started.state = o.stepPlayback(started.state, event).state;
		away -= course.ahead;
		feed({ tick: clock() }, started);
	};

	return {
		preview: (request) => {
			if (session !== null) drop();
			editing.draw(request);
		},
		play,
		previewSource: editing.source,
		layoutTool: editing.layoutTool,
		elementTool: editing.elementTool,
		objectSpot: editing.objectSpot,
		standing: () => (session === null || (ticking && !resting()) ? null : objectStage(drawing, session.showing, session.place.value)),
		freeze: (on) => {
			if (frozen === on) return;
			frozen = on;
			schedule();
			auto.freeze(on);
		},
		cover: (on) => {
			if (covered === on) return;
			covered = on;
			schedule();
			auto.cover(on);
		},
		pause: auto.pause,
		loop: (ms, hold) => {
			loopMs = ms ?? undefined;
			pausedMove = hold ? session?.move?.number : undefined;
			if (ms === null) {
				endedMove = session?.move?.number;
				auto.stop();
				carried = null;
			}
			schedule();
		},
		canvas: () => session?.showing.plan.canvas ?? null,
		open,
		key: (press) => {
			const current = session;
			if (current === null) return;
			playKey(press, o.keyCommand, (event) => turn(event, current));
		},
		next: () => {
			if (session !== null) turn({ next: true }, session);
		},
		prev: () => {
			if (session !== null) turn({ prev: true }, session);
		},
		seek,
		halt: () => {
			if (session !== null && ticking && !session.settled) seek(session.audience.at());
		},
		position: () => {
			if (session === null) return null;
			const { audience, place, showing: { plan: { stops }, timeline }, time } = session;
			const seen = audience.at();
			const seenSegment = stops[seen]?.segment.value ?? 0;
			return {
				at: place.value, total: stops.length, time, segment: stops[place.value]?.segment.value ?? 0,
				seen, unseen: audience.unseen(),
				...(seen === place.value && !session.settled && session.transitionFrom !== null && { transitionFrom: session.transitionFrom }),
				seenSegment, ...(timeline.firstPage && { seenPage: timeline.firstPage + seenSegment }), seenBeat: seen - stops.findIndex((stop) => stop.segment.value === seenSegment),
				seenId: timeline.segments[seenSegment]?.id ?? '', seenProgress: stops[seen]?.progress.value ?? 0
			};
		},
		arrival: (slide) => {
			const index = slide - (session?.showing.timeline.firstPage ?? 1);
			const at = session?.showing.plan.stops.findIndex((stop) => stop.segment.value === index) ?? -1;
			return at < 0 ? null : at;
		},
		find: (place) => (session === null ? null : findPlace(session.showing.timeline, place)),
		slide: (segment) => {
			const timeline = session?.showing.timeline;
			const index = timeline?.segments.findIndex(({ id }) => id === segment) ?? -1;
			return index < 0 ? null : index + (timeline?.firstPage ?? 1);
		},
		missing: () => drawing.missing(),
		// 고른 테마를 바꾸고 지금 자리(가는 중이면 가던 자리)로 건너뛰어 그 테마로 다시 그린다. key·theme 에는 번호가 없어 덱의 seq 로 답한다
		theme: (change) => {
			const current = session;
			if (current === null) return;
			current.showing.chosen = change.theme;
			feed({ seek: current.place.value }, current);
		},
		forget,
		clear: () => drawing.clear(),
		fit: () => { drawing.fit(); editing.fit(); o.watch.fitted?.(); }
	};
}
