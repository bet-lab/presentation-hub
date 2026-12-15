import { holdMotions, noteMotions, resumeMotions, type Motion, type Motions } from './animations.client.ts';
import { Detail, StopIndex, ThemeName, type FontTimeout } from './deck.values.ts';
import { InvalidValue, SceneProps } from './scene-input.values.ts';
import { stopAt } from './deck.decide.ts';
import { NoTheme, PlanRejected, type DeckMessage, type DeckPlan, type KeyPress, type ThemeChange, type ThemeNotice } from './deck.model.ts';
import { readExpanderInput, readPlan } from './deck-plan.wire.ts';
import type { StageEffects } from './effects.client.ts';
import { readFrame, readMoveProgress } from './frame.wire.ts';
import { playKey } from './input.client.ts';
import type { StageInput } from './load.model.ts';
import { deckRejectedJson, errorMessage, noticeJson, sceneInputJson, stopFailedJson, stopJson, type PlayerReplyJson } from './message.wire.ts';
import { migrateSegment } from './migrate.client.ts';
import { createStageFrame, mountSceneModule, type MountedSceneModule, type ViewSource } from './mount.client.ts';
import {
	LOAD_TIMEOUT_MS,
	detachLinks,
	discardFrame,
	prepareScene,
	removePlaced,
	sameSceneOrThrow,
	settleFailureText,
	type Placed,
	type Prepared
} from './place.client.ts';
import type { Readiness } from './ready.client.ts';
import { SettleCancelled, SettleFailed, type SettleResult } from './ready.model.ts';
import { settledJson } from './ready.wire.ts';
import type {
	ExpandDeck,
	FrameJson,
	KeyCommand,
	MoveProgress,
	PlaybackEventJson,
	PlaybackInitial,
	PlaybackJson,
	PlaybackStep,
	TimelineJson
} from './ports.ts';
import { frameSegments } from './segment.decide.ts';
import type { Frame, SegmentDraw } from './segment.model.ts';
import { createThemeStyles } from './theme.client.ts';

// 덱 길. deck 을 펴서 재생(배선이 넘긴 playback 의 함수)을 시작하고, 재생이 낸 효과를 실행한다. 키·테마·시계·준비됨의 결과·자동 진행의
// 대기는 모두 재생의 사건으로 넣는다. 무엇을 그리고 언제 답할지는 재생이 정하고, 이 파일은 그 효과를 화면과 답으로 옮긴다.
// - frame: 그 프레임을 그린다. 이동 번호가 바뀌면 앞 이동의 일(불러오기, 테마 걸기, 준비됨)을 그만두게 하고 새 일을 시작한다. 같은
//   번호의 프레임은 그 일을 이어 가며, 불러오기를 다시 시작하지 않고 늘 가장 새 프레임을 그린다. 기다릴 것이 없으면 그 차례 안에 그린다.
// - settle: 그때 그린 프레임의 모든 구간(앞뒤 구간의 불러오기와 올리기 포함)과 글꼴, 프레임 둘을 기다리고 그 결과를 재생에 넣는다.
//   시간 넘김과 실패는 그 자리로 stop-failed 를 답한다. 취소(더 새 이동이 왔다)는 답하지 않고 재생에도 넣지 않는다.
// - autoAfter: 그 ms 뒤에 autoDue 를 넣는다. 새 이동, 새 deck, 닫기가 그 대기를 푼다.
// - arrived: 그 자리로 stop 을 답한다. 허브에 가는 stop 은 이것뿐이다.
// 재생이 프레임을 내며 앞으로 가는 동안(다음 키, 자동 진행, 그 뒤의 tick)에는 문서가 보이는 동안 프레임마다 tick 을 넣는다. 건너뛰어
// 서면 tick 을 멈춘다. 문서가 숨으면 tick 을 멈추고, 다시 보이면 가던 자리로 건너뛴다(숨은 동안의 시간은 넣지 않는다).
// 프레임 하나는 구간 셋(지금 구간과 그 앞뒤, 전환 중이면 나가는 구간)으로 그린다. 구간마다 무대 틀(.ph-stage > .ph-theme)이 하나이고,
// 보이는 구간은 하나다(segment.decide.ts 의 visibility). 같은 deck 과 같은 테마에서 남는 구간은 다시 올리지 않고 update 하며, 셋 밖의
// 구간은 destroy 한다. 진행도는 timeline 의 진행도 포트로 얻는다. 장면이 deck 메시지에 없는 구간은 장면 id 를 적은 상자로 그린다.
// 구간을 올릴 때 그 구간의 props 를 장면 판으로 한 번 옮기고(migrate.client.ts), 옮기지 못한 구간은 까닭을 적은 상자로 그린다.
// 지금 구간을 불러오는 대로 화면을 바꿔 보이고, 새로 드는 앞뒤 구간은 그 뒤 불러오는 대로 숨겨 올린다. 구간마다 장면의 약속이 끝나면
// 무대의 CSS 움직임을 그 구간의 시각에 맞춘다. 어느 구간이든 실패하면 그 구간만 거두고 그 이동은 stop-failed 다. 장면 청크는 받은
// importChunk 로 불러온다(계산한 import() 는 player.client.ts 한 곳에 있다). 일의 번호와 그만두기(begin)와 준비됨은 플레이어가 가진다.
// 장면이 돌려준 약속 가운데 mount 의 ready 에는 올릴 때 한 번, update 의 약속에는 부를 때마다 한 번 처리를 건다. 그 결과는 구간에 적어
// 두고, 그 구간을 맡은 이동이 둔 듣는 쪽으로 알린다(Segment, Watcher). 같은 ready 에 프레임마다 처리를 더 걸지 않는다.

/** 일 하나: 그 일을 그만두게 하는 신호와 그 일의 번호(준비됨이 이 번호로 묶인다) */
export type Job = { readonly signal: AbortSignal; readonly move: number };

export type DeckPlayerOptions = {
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
	initialPlayback: PlaybackInitial;
	stepPlayback: PlaybackStep;
	keyCommand: KeyCommand;
	readiness: Readiness;
	/** 새 일을 시작한다. 앞 일을 그만두게 하고(앞 이동의 settle 도 취소한다) 새 일을 돌려준다 */
	begin(): Job;
	reply(message: PlayerReplyJson): void;
	/** load 길이 올린 장면을 거둔다. 덱의 구간을 화면에 올리는 그때 부른다 */
	release(): void;
};

export type DeckPlayer = {
	/** 새 deck. 번호는 플레이어가 이미 보았다 */
	open(message: DeckMessage): void;
	/** 허브가 넘긴 키. 재생의 사건으로 읽어 넣는다 */
	key(press: KeyPress): void;
	theme(change: ThemeChange): void;
	/** 지금 덱을 없앤다(load 나 거절이 왔다, 닫는다). tick·자동 진행의 대기·가시성 듣기를 거둔다. 화면은 그대로 둔다 */
	forget(): void;
	/** 올린 구간을 모두 거둔다(load 가 장면을 올린다, 닫는다) */
	clear(): void;
	fit(): void;
};

/** 고른 테마 하나를 이 덱의 테마 목록으로 걸어 본 판정: 그때 낸 알림(theme-unavailable·font-unavailable, 낸 차례) */
type Verdict = { readonly chosen: ThemeName; readonly notices: readonly ThemeNotice[] };
/**
 * 지금 덱: 가장 큰 seq 의 deck. 편 덱과 그 JSON(진행도 포트와 재생에 넘긴다), 재생의 상태(뜻 모르는 JSON), 고른 테마, 마지막으로
 * 그린 프레임의 정지 자리, 지금 이동의 일, 마지막 테마 판정을 함께 둔다
 */
type Session = {
	readonly message: DeckMessage;
	readonly plan: DeckPlan;
	readonly timeline: TimelineJson;
	state: PlaybackJson;
	chosen: ThemeName;
	place: StopIndex;
	work: MoveWork | null;
	verdict: Verdict | null;
};
/** 그리기 하나(mount 의 첫 그리기, update 하나)의 결과: 기다리는 중, 끝남, 거절됨 */
type DrawState = 'pending' | 'done' | { readonly error: unknown };
/**
 * 구간을 맡은 이동이 그 구간에 둔 듣는 쪽. 그 구간의 첫 그리기나 update 가 끝나면 changed 를, 거절되면 failed 를 부른다. failed 는 그
 * 이동의 실패로 다루고 그 까닭을 돌려준다. 구간마다 하나이고, 더 새 이동이 그 구간을 맡으면 그 이동의 것으로 바뀐다
 */
type Watcher = { readonly work: MoveWork; changed(): void; failed(error: unknown): Error };
/**
 * 띄운 구간 하나. input 은 마지막으로 그린 편 덱의 입력이고(다시 그릴지 가를 때 견준다), props 는 장면 판으로 옮긴 props 다(올릴 때
 * 한 번 옮기고, 장면에 넘기는 입력은 늘 이 props 를 쓴다).
 * - first: 올릴 때의 첫 그리기(mount 의 ready)의 결과. 그 약속에는 올릴 때 한 번만 처리를 건다.
 * - serial·latest: 가장 새 update 의 번호와 그 결과. update 한 적이 없으면 끝난 것으로 둔다. 프레임 하나가 그려졌다는 것은 첫
 *   그리기가 끝났고 그 프레임의 update 도 끝났다는 것이다.
 * - watcher: 이 구간을 맡은 이동이 둔 듣는 쪽. 그리기를 시작한 이동이 그만둬져도, 그 뒤에 맡은 이동이 그 결과를 받는다.
 * - held: 가장 새 그리기 뒤에 살아 있는 일이 움직임을 기준 시각에 멈췄는지다. 멈추지 못한 채 남은 구간(그 일이 그만둬졌다)은 다음
 *   이동이 그 그리기를 이어 기다려 멈춘다. heldAt 은 엔진이 움직임을 멈춰 둔 시각(초)이고, 흐르고 있으면 null 이다.
 * - aligned: 움직임이 마지막으로 맞춘 시각에서 이어 흐르고 있는지다. 올린 그대로면 거짓이다(CSS 움직임이 올린 때부터 흐른다). 멈추려는
 *   일(건너뛰기, 앞뒤 구간)이 그 구간을 맡으면 거짓으로 두고 멈춘 뒤 참으로 둔다. 그 일이 그만둬져 멈추지 못했으면 거짓으로 남는다.
 *   앞으로 가는 이동이 흐르게 하는 동안에는 바꾸지 않는다(잇단 앞으로 가는 이동에서 다시 맞추지 않는다)
 * - seen: 이 구간이 본 @keyframes 애니메이션. 올릴 때와 update 할 때마다 그때의 움직임 목록을 더한다. 끝나서 목록에서 빠진 유한
 *   애니메이션도 기준 화면에서 맞추려는 것이다(animations.client.ts). 구간을 내리면 버린다
 */
type Segment = {
	readonly placed: Placed;
	input: StageInput;
	readonly props: SceneProps;
	first: DrawState;
	serial: number;
	latest: DrawState;
	watcher: Watcher | null;
	held: boolean;
	heldAt: number | null;
	aligned: boolean;
	readonly seen: Set<Motion>;
};
/** 화면에 띄운 구간들과 그것이 선 곳(deck, 건 테마, 고른 테마). 구간 번호마다 하나다 */
type Screen = { readonly message: DeckMessage; readonly theme: ThemeName | NoTheme; chosen: ThemeName; readonly segments: Map<number, Segment> };
/**
 * 구간을 올릴 거리: 불러온 장면, 장면이 deck 메시지에 없음, 불러오지 못함, 그만둠. 불러온 장면의 스타일은 그 일을 그만두면 바로 뗀다.
 * 올리거나 버릴 때 claim 으로 그 떼기를 거둔다
 */
type Fresh = { readonly prepared: Prepared; claim(): void } | { readonly missing: string } | { readonly error: unknown } | null;
/** 이동 하나에서 구간 하나를 불러오는 일. fresh 는 끝나면(한도를 넘겨 끝낸 것도) 채우고 promise 도 그때 끝난다. used 는 올렸거나 버렸는지다 */
type Loading = { readonly promise: Promise<Fresh>; fresh: Fresh | undefined; used: boolean };
/** 테마: 아직 걸지 않음, 거는 중, 걸었음, 걸다 던짐 */
type ThemeState = 'unknown' | 'applying' | 'known' | 'failed';
/**
 * 이동 하나(재생의 이동 번호 하나)의 일. 같은 번호의 프레임은 이 일을 이어 간다. 이 이동의 테마 판정은 덱(Session.verdict)에 두고,
 *   알림은 끝 답(stop·stop-failed)마다 그 답 바로 앞에 보낸다(answer).
 * - forward: 앞으로 가는 이동이다(다음, 자동 진행). 지금 구간의 CSS 움직임을 멈추지 않고 다시 흐르게 한다. 건너뛴 이동은 멈춘다.
 * - noticing: 이 이동의 테마 판정을 아직 기다리는 중이다. 답이 판정 뒤에 가도록 settle 을 기다리게 한다.
 * - painted: 이 이동의 프레임을 한 번이라도 다 그렸다. currentDrawn: 지금 구간을 이 이동에서 그렸다(처음 그릴 때는 입력이 같아도 그린다).
 * - tracks: 구간마다 이 이동이 기다리는 것(Tracking). settle 이 그 가운데 그때까지 끝나지 않은 것을 기다린다.
 * - removed: 이 이동에서 실패해 거둔 구간. 같은 이동의 뒤 프레임은 다시 올리지 않는다. failure 는 이 이동의 첫 실패의 글이다.
 * - flowing: 이 이동에서 움직임을 흐르게 한 구간. 앞으로 가는 동안의 프레임마다 다시 맞추거나 흐르게 하지 않는다.
 * - broken: 화면을 둔 답(stop 으로 이어진 준비됨, 시간 넘김) 뒤에 그리지 못한 구간. 화면은 그대로 두고 이 이동에서는 더 update 하지
 *   않는다. 답으로 알릴 길이 없어 콘솔에 한 번 적는다.
 * - answered: 이 이동의 끝 답. 실패로 답한 뒤 실패한 구간은 거두고, 화면을 둔 답 뒤에 실패한 구간은 둔다(broken).
 */
type MoveWork = {
	readonly session: Session;
	readonly job: Job;
	readonly move: number;
	readonly forward: boolean;
	frame: Frame;
	draws: readonly SegmentDraw[];
	themeState: ThemeState;
	theme: ThemeName | NoTheme;
	noticing: boolean;
	painted: boolean;
	currentDrawn: boolean;
	readonly loads: Map<number, Loading>;
	readonly tracks: Map<number, Tracking>;
	readonly removed: Set<number>;
	readonly flowing: WeakSet<Segment>;
	readonly broken: Set<number>;
	failure: string | null;
	settleAsked: boolean;
	settling: boolean;
	answered: Answered;
};
/** 이동의 끝 답: 아직 없음, 화면을 둔 답(준비됨, 시간 넘김), 실패 */
type Answered = 'none' | 'kept' | 'failed';
/**
 * 이동 하나가 구간 하나에서 기다리는 것.
 * - pending: 이 이동이 그 구간에서 시작해 아직 끝나지 않은 그리기와 그 뒤의 움직임 맞추기의 약속. 끝나면 뺀다. 거절된 것은 남아,
 *   준비됨이 그 거절을 본다. 준비됨이 기다릴 것을 모은 뒤에 시작한 update 의 약속은 넣지 않는다.
 * - gate: 이 이동이 시작하지 않았지만 끝나야 하는 것(올릴 때의 첫 그리기, 앞 이동이 시작한 가장 새 update)을 기다리는 약속. 구간마다
 *   하나만 두고 pending 에도 넣는다. 프레임마다 늘지 않는다.
 * - adopted: 이 이동이 그 구간을 그리지 않고 맡았다. 앞 이동이 시작한 가장 새 update 를 이어 기다린다.
 * - drew: 이 이동이 시작한 그리기 가운데 update 까지 끝난 것이 있다(올리기는 update 가 없어 올린 때부터 참이다). 첫 그리기도 끝나
 *   있으면 이 이동의 프레임 하나가 그려진 것이다.
 */
type Tracking = {
	readonly pending: Set<Promise<unknown>>;
	gate: { readonly promise: Promise<void>; resolve(): void; reject(reason: Error): void } | null;
	adopted: boolean;
	drew: boolean;
};
/** 재생에 넣을 사건 하나와 그것이 속한 덱 */
type Fed = { readonly event: PlaybackEventJson; readonly session: Session };

const sameTheme = (a: ThemeName | NoTheme, b: ThemeName | NoTheme): boolean =>
	a instanceof ThemeName ? b instanceof ThemeName && a.is(b) : !(b instanceof ThemeName);
/** props 를 값으로 견준다. 프레임마다 같은 편 덱의 props 를 그대로 넘기므로 같은 객체면 글로 바꾸지 않는다 */
const sameProps = (a: SceneProps, b: SceneProps): boolean =>
	a === b || a.entries === b.entries || JSON.stringify(a.entries) === JSON.stringify(b.entries);
/** 장면에 넘길 입력이 값으로 같은지 */
const sameInput = (a: StageInput, b: StageInput): boolean =>
	a.time.seconds === b.time.seconds &&
	a.progress.value === b.progress.value &&
	a.phase.name === b.phase.name &&
	a.mode.name === b.mode.name &&
	a.seed.value === b.seed.value &&
	a.canvas.width === b.canvas.width &&
	a.canvas.height === b.canvas.height &&
	sameProps(a.props, b.props);
const asError = (error: unknown): Error => (error instanceof Error ? error : new Error(errorMessage(error)));

/**
 * 장면을 그리지 못한 구간에 장면 대신 놓는 상자. 제목 줄과, 있으면 그 아래 작은 글의 까닭 줄을 적는다. 상자의 종류는 attribute
 * (data-*)에 장면 id 로 단다. update 할 것이 없고, destroy 하면 상자를 뗀다
 */
const sceneBox = (target: HTMLElement, attribute: string, id: string, heading: string, detail: string | null): MountedSceneModule => {
	const doc = target.ownerDocument;
	const box = doc.createElement('div');
	const line = (text: string, font: string): void => {
		const p = doc.createElement('p');
		p.style.margin = '0';
		p.style.font = font;
		p.textContent = text;
		box.append(p);
	};
	box.setAttribute(attribute, id);
	box.style.position = 'absolute';
	box.style.inset = '48px';
	box.style.display = 'flex';
	box.style.flexDirection = 'column';
	box.style.alignItems = 'center';
	box.style.justifyContent = 'center';
	box.style.gap = '12px';
	box.style.padding = '48px';
	box.style.boxSizing = 'border-box';
	box.style.border = '2px dashed #9ca3af';
	box.style.color = '#4b5563';
	box.style.background = '#f9fafb';
	box.style.textAlign = 'center';
	line(heading, '600 32px/1.4 system-ui, sans-serif');
	if (detail !== null) line(detail, '400 22px/1.5 system-ui, sans-serif');
	target.append(box);
	return { update: () => {}, destroy: () => box.remove() };
};

/** 장면이 deck 메시지에 없는 구간의 상자. 장면 id 를 적는다 */
const missingBox = (target: HTMLElement, id: string): MountedSceneModule =>
	sceneBox(target, 'data-missing-scene', id, `장면 ${id} 가 없습니다`, null);

/** 장면 판으로 props 를 옮기지 못한 구간의 상자. 장면 id 와 옮기지 못한 까닭을 적는다 */
const unmigratedBox = (target: HTMLElement, id: string, reason: string): MountedSceneModule =>
	sceneBox(target, 'data-unmigrated-scene', id, `장면 ${id} 를 그리지 못했습니다`, reason);

/** 앞뒤 구간의 실패. 까닭에 그 구간과 장면, 원래 까닭을 싣는다 */
const neighborError = (draw: SegmentDraw, error: unknown): Error =>
	new Error(`앞뒤 구간 ${draw.segment.index.value}(장면 ${draw.segment.scene.text})이 준비되지 못했다: ${errorMessage(error)}`);

export function createDeckPlayer(o: DeckPlayerOptions): DeckPlayer {
	const doc = o.root.ownerDocument;
	let session: Session | null = null;
	let screen: Screen | null = null;
	/** 재생에 넣을 사건의 줄. 사건을 넣는 사이(효과를 실행하는 중)에 생긴 사건은 그 뒤에 차례로 넣는다 */
	const queue: Fed[] = [];
	let draining = false;
	/** 앞으로 가는 동안이라 프레임마다 tick 을 넣는다 */
	let ticking = false;
	let cancelTick: (() => void) | null = null;
	let cancelAuto: (() => void) | null = null;
	let stopListening: (() => void) | null = null;
	/** 엔진이 멈춘 @keyframes 애니메이션. 앞으로 가는 이동은 이것만 다시 흐르게 한다(animations.client.ts) */
	const enginePaused = new WeakSet<Motion>();
	const themes = createThemeStyles({
		doc,
		styleLoaded: (link) => o.styleLoaded(link),
		fontLoaded: (link, url) => o.fontLoaded(link, url),
		dropFonts: (link, urls) => o.dropFonts(link, urls),
		after: (ms, done) => o.effects.after(ms, done),
		fontTimeout: o.fontTimeout
	});
	const place = { doc, importChunk: (url: string) => o.importChunk(url), styleLoaded: (link: HTMLLinkElement) => o.styleLoaded(link) };

	/** 구간 하나를 거둔다. 그 구간이 아직 화면에 있을 때만이다 */
	const removeSegment = (index: number, segment: Segment): void => {
		if (screen === null || screen.segments.get(index) !== segment) return;
		screen.segments.delete(index);
		segment.seen.clear();
		removePlaced(segment.placed);
	};

	const clear = (): void => {
		if (screen === null) return;
		const last = screen;
		screen = null;
		for (const segment of last.segments.values()) {
			segment.seen.clear();
			removePlaced(segment.placed);
		}
	};

	/** 구간이 지금 건 @keyframes 애니메이션을 그 구간의 기억에 더한다. 구간을 올리거나 update 할 때마다 부른다 */
	const note = (segment: Segment): void => noteMotions(o.motions(segment.placed.frame.target), segment.seen);

	/** 구간을 올릴 거리를 마련한다. 던지는 것은 받아 Fresh 로 돌려준다 */
	const load = async (message: DeckMessage, draw: SegmentDraw, signal: AbortSignal): Promise<Fresh> => {
		const scene = message.scenes.find(draw.segment.scene);
		if (scene === null) return { missing: draw.segment.scene.text };
		try {
			const prepared = await prepareScene(place, scene, signal);
			if (prepared === null) return null;
			// 불러오기가 끝난 차례와 이 차례 사이에 그 일을 그만뒀을 수 있다. 이미 그만둔 신호에 건 처리는 불리지 않으므로 여기서 뗀다
			if (signal.aborted) {
				detachLinks(prepared.links);
				return null;
			}
			// 다른 구간을 기다리는 사이 그 일을 그만두면 이 스타일은 바로 뗀다
			const drop = (): void => detachLinks(prepared.links);
			signal.addEventListener('abort', drop, { once: true });
			return { prepared, claim: () => signal.removeEventListener('abort', drop) };
		} catch (error) {
			return { error };
		}
	};

	/** 올리지 않을 거리의 스타일을 뗀다 */
	const dropFresh = (fresh: Fresh): void => {
		if (fresh === null || !('prepared' in fresh)) return;
		fresh.claim();
		detachLinks(fresh.prepared.links);
	};

	/** 장면 모듈의 판으로 구간의 props 를 옮긴다. 편 덱(timeline)의 그 구간을 받은 그대로 넘긴다. 옮기지 못하면 그 까닭을 돌려준다 */
	const migrated = (module: Prepared['module'], draw: SegmentDraw, timeline: TimelineJson): SceneProps | { error: string } => {
		const planned = timeline.segments[draw.segment.index.value];
		if (planned === undefined) return { error: `편 덱에 구간 ${draw.segment.index.value} 이 없다` };
		const result = migrateSegment(module, planned);
		if ('error' in result) return result;
		const props = SceneProps.parse(result.props);
		return props instanceof InvalidValue ? { error: '옮긴 props 가 객체가 아니다' } : props;
	};

	/**
	 * 이 구간을 이 프레임에 올린다. 장면을 올리기 전에 그 구간의 props 를 장면 판으로 옮기고, 옮긴 props 로 mount 한다. 옮기지 못하면
	 * 장면을 올리지 않고(스타일도 뗀다) 까닭을 적은 상자를 놓는다. mount 가 던지면 무대 틀과 스타일을 거두고 던진다
	 */
	const mount = (draw: SegmentDraw, fresh: Prepared | string, theme: ThemeName | NoTheme, timeline: TimelineJson): Segment => {
		const props = typeof fresh === 'string' ? draw.input.props : migrated(fresh.module, draw, timeline);
		const frame = createStageFrame(o.root, o.view, draw.input.canvas, theme);
		frame.setVisibility(draw.visibility);
		const placed = (mounted: MountedSceneModule, links: readonly HTMLLinkElement[], shown: SceneProps): Segment => {
			const segment: Segment = {
				placed: { mounted, frame, links },
				input: draw.input,
				props: shown,
				first: 'pending',
				serial: 0,
				latest: 'done',
				watcher: null,
				held: false,
				heldAt: null,
				aligned: false,
				seen: new Set()
			};
			// 첫 그리기의 약속에는 여기서 한 번만 처리를 건다. 그 결과는 구간에 적고, 그때 이 구간을 맡은 이동에 알린다. 장면이 이미
			// 올라와 있으므로, 그 약속을 읽다 던지는 것도 거절로 받아 그 구간의 실패로 보낸다(구간을 거두는 길이 장면과 틀과 스타일을 거둔다)
			let first: Promise<void>;
			try {
				first = Promise.resolve(mounted.ready);
			} catch (error) {
				first = Promise.reject(asError(error));
			}
			void first.then(
				() => {
					segment.first = 'done';
					segment.watcher?.changed();
				},
				(error: unknown) => {
					segment.first = { error };
					segment.watcher?.failed(error);
				}
			);
			return segment;
		};
		if (typeof fresh === 'string') return placed(missingBox(frame.target, fresh), [], draw.input.props);
		if (!(props instanceof SceneProps)) {
			detachLinks(fresh.links);
			return placed(unmigratedBox(frame.target, draw.segment.scene.text, props.error), [], draw.input.props);
		}
		let mounted: MountedSceneModule;
		try {
			mounted = mountSceneModule(frame.target, fresh.module, sceneInputJson(draw.input.withProps(props)), o.resolver, (m) =>
				sameSceneOrThrow(m, draw.segment.scene)
			);
		} catch (error) {
			discardFrame(frame, fresh.links);
			throw error;
		}
		return placed(mounted, fresh.links, props);
	};

	// ---------- 이동의 일 ----------

	const aborted = (work: MoveWork): boolean => work.job.signal.aborted;

	/** 지금 구간의 번호: 프레임의 정지 자리가 속한 구간. 프레임은 읽을 때 덱 안의 자리인지 보았다 */
	const currentIndexOf = (work: MoveWork): number => stopAt(work.session.plan, work.frame.stop)?.segment.value ?? -1;

	/** 이 이동의 실패를 적는다. 첫 실패만 남긴다. 그만둔 일이나 이미 답한 이동이면 적지 않는다 */
	const recordFailure = (work: MoveWork, text: string): void => {
		if (aborted(work) || work.answered !== 'none' || work.failure !== null) return;
		work.failure = text;
	};

	/**
	 * 구간 하나가 실패했다. 그 구간을 거두고 이 이동에서 다시 올리지 않으며 그 까닭을 적는다. 지금 구간은 원래 까닭, 앞뒤 구간은 그
	 * 구간을 밝힌 까닭이다. 그만둔 일이면 화면을 바꾸지 않는다(더 새 이동이 그 구간을 쓴다). 이미 답한 이동이면 답은 다시 보내지 않고
	 * 콘솔에 적는다(이동·구간마다 한 번): 실패로 답한 이동이면 그 구간도 거둔다(실패한 구간들의 차례가 달라도 남는 구간이 같다). 화면을
	 * 둔 답(stop 으로 이어진 준비됨, 시간 넘김) 뒤면 화면을 바꾸지 않고, 그 이동에서는 그 구간을 더 update 하지 않는다
	 */
	const failSegment = (work: MoveWork, index: number, draw: SegmentDraw, segment: Segment, error: unknown): Error => {
		const reason = index === currentIndexOf(work) ? asError(error) : neighborError(draw, error);
		if (aborted(work)) return reason;
		if (work.answered === 'failed') {
			if (!work.removed.has(index)) {
				work.removed.add(index);
				removeSegment(index, segment);
				console.error(`실패로 답한 뒤 구간 ${index}(장면 ${draw.segment.scene.text})도 그리지 못해 거둔다`, reason);
			}
			return reason;
		}
		if (work.answered === 'kept') {
			if (!work.broken.has(index)) {
				work.broken.add(index);
				console.error(`답한 뒤 구간 ${index}(장면 ${draw.segment.scene.text})을 그리지 못해 이 이동에서는 더 update 하지 않는다`, reason);
			}
			return reason;
		}
		removeSegment(index, segment);
		work.removed.add(index);
		recordFailure(work, reason.message);
		return reason;
	};

	/** 구간의 움직임을 그 구간의 가장 새 입력의 시각에 멈춘다(기준 화면) */
	const hold = (segment: Segment): void => {
		const time = segment.input.time;
		holdMotions(o.motions(segment.placed.frame.target), time, enginePaused, segment.seen);
		segment.aligned = true;
		segment.held = true;
		segment.heldAt = time.seconds;
	};

	/**
	 * 앞으로 가는 이동의 지금 구간의 움직임을 흐르게 한다(그 이동에서 한 번). 맞춘 시각에서 이어 흐르는 중이면 건드리지 않는다. 맞춘
	 * 시각에서 흐르고 있지 않거나(새로 올렸다, 멈추려던 일이 그만둬졌다) 엔진이 멈춰 둔 시각이 가장 새 입력의 시각과 다르면(그리기의
	 * 약속이 늦게 끝나는 사이 프레임이 더 그려졌다) 먼저 가장 새 입력의 시각에 맞춘다. 멈춰 둔 시각이 그 시각과 같으면 다시 맞추지 않아,
	 * 이 이동의 update 가 시작한 전환을 끝 상태로 넘기지 않는다
	 */
	const flow = (work: MoveWork, segment: Segment): void => {
		work.flowing.add(segment);
		const motions = o.motions(segment.placed.frame.target);
		const time = segment.input.time;
		if (!segment.aligned || (segment.heldAt !== null && segment.heldAt !== time.seconds)) {
			holdMotions(motions, time, enginePaused, segment.seen);
			segment.aligned = true;
		}
		// 흐르는 구간은 다음 이동이 다시 멈출 때까지 멈춰 둔 것(held)이 아니다. 맞춘 시각에서 이어 흐르므로 aligned 는 그대로 둔다
		resumeMotions(motions, enginePaused, segment.seen);
		segment.held = false;
		segment.heldAt = null;
	};

	/** 이 이동이 그 구간에서 따로 기다리던 것(gate)이 다 끝났으면 그 기다림을 푼다 */
	const release = (tracking: Tracking, segment: Segment): void => {
		if (tracking.gate === null || segment.first !== 'done' || (tracking.adopted && segment.latest !== 'done')) return;
		tracking.pending.delete(tracking.gate.promise);
		tracking.gate.resolve();
		tracking.gate = null;
	};

	/**
	 * 이 이동이 구간을 맡는다(올렸다, update 했다, 그리지 않고 이어받았다). 그 구간에 이 이동의 듣는 쪽을 두고, 이 이동이 기다릴 것을
	 * 적는다. 그리기가 끝날 때마다 이 일이 살아 있으면 움직임을 맞춘다:
	 * - 앞으로 가는 이동의 지금 구간은 이 이동이 시작한 그리기 가운데 어느 것이든 처음 끝난 때(첫 그리기도 끝나 있을 때) 움직임을
	 *   흐르게 한다(flow). 가장 새 그리기가 아니어도 된다. 약속이 다음 프레임보다 늦게 끝나는 장면에서도 그 이동 안에 흐르기 시작한다.
	 * - 그 밖의 구간은 가장 새 그리기가 끝난 때 그 입력의 시각에 멈춘다(hold). 멈추는 쪽은 마지막 입력의 화면만 뜻이 있다.
	 * 거절은 어느 프레임의 약속이든 그 구간의 실패다. 맞추다 던지면 그 이동의 실패로 적는다(화면은 둔다)
	 */
	const track = (work: MoveWork, index: number, draw: SegmentDraw, segment: Segment, drawn: 'mounted' | 'updated' | 'kept'): Tracking => {
		const flows = work.forward && index === currentIndexOf(work);
		// 멈추려는 일이 맡은 구간은 멈출 때까지 맞춘 것이 아니다. 그 일이 그만둬지면 옛 시각으로 흐르고 있다
		if (!flows) segment.aligned = false;
		const tracking: Tracking = work.tracks.get(index) ?? { pending: new Set(), gate: null, adopted: drawn === 'kept', drew: false };
		work.tracks.set(index, tracking);
		if (drawn !== 'kept') tracking.adopted = false;
		if (drawn === 'mounted') tracking.drew = true;
		let watcher = segment.watcher;
		if (watcher === null || watcher.work !== work) {
			watcher = {
				work,
				changed: () => {
					// 화면을 둔 답 뒤에 실패해 그대로 두기로 한 구간(broken)은 옛 약속이 늦게 끝나도 움직임을 건드리지 않는다
					if (!aborted(work) && !work.broken.has(index) && segment.first === 'done' && screen?.segments.get(index) === segment) {
						try {
							if (flows) {
								if (tracking.drew && !work.flowing.has(segment)) flow(work, segment);
							} else if (segment.latest === 'done' && !segment.held) {
								hold(segment);
							}
						} catch (error) {
							recordFailure(work, errorMessage(error));
						}
					}
					release(tracking, segment);
				},
				failed: (error) => {
					const reason = failSegment(work, index, draw, segment, error);
					if (tracking.gate !== null) {
						tracking.gate.reject(reason);
						tracking.gate = null;
					}
					return reason;
				}
			};
			segment.watcher = watcher;
		}
		const listening = watcher;
		// 앞 이동이 본 실패(첫 그리기, 이어받은 가장 새 update)는 이 이동의 실패이기도 하다
		const broken = typeof segment.first === 'object' ? segment.first : drawn === 'kept' && typeof segment.latest === 'object' ? segment.latest : null;
		if (broken !== null) {
			const rejected = Promise.reject(listening.failed(broken.error));
			rejected.catch(() => {});
			tracking.pending.add(rejected);
			return tracking;
		}
		if (segment.first === 'pending' || (tracking.adopted && segment.latest === 'pending')) {
			if (tracking.gate === null) {
				let resolve = (): void => {};
				let reject: (reason: Error) => void = () => {};
				const promise = new Promise<void>((res, rej) => {
					resolve = res;
					reject = rej;
				});
				promise.catch(() => {});
				tracking.gate = { promise, resolve, reject };
				tracking.pending.add(promise);
			}
		} else if (drawn === 'kept') {
			// 기다릴 그리기가 없다. 다음 차례에 움직임을 맞추고, 준비됨이 그 일을 기다리게 한다
			const aligning: Promise<void> = Promise.resolve().then(() => {
				tracking.pending.delete(aligning);
				listening.changed();
			});
			tracking.pending.add(aligning);
		} else {
			release(tracking, segment);
		}
		return tracking;
	};

	/**
	 * 구간을 update 한 뒤 부른다. result 는 그 update 가 돌려준 것이다. 그 약속을 이 이동이 그 구간에서 기다리는 것에 넣고, 끝나면 빼며
	 * 그 구간을 맡은 이동에 알린다. 거절되면, 이 이동이 아직 그 구간을 맡고 있거나 더 새 이동이 그 구간을 다시 그리지 않고 이어받았을
	 * 때 그 이동의 실패다(그만둔 이동의 옛 update 가 늦게 거절해도 더 새 update 가 쓰는 구간을 거두지 않는다)
	 */
	const updated = (work: MoveWork, index: number, draw: SegmentDraw, segment: Segment, result: void | Promise<void>): void => {
		segment.serial += 1;
		const serial = segment.serial;
		segment.latest = 'pending';
		const tracking = track(work, index, draw, segment, 'updated');
		const done: Promise<void> = Promise.resolve(result).then(
			() => {
				tracking.pending.delete(done);
				if (segment.serial === serial) segment.latest = 'done';
				const watcher = segment.watcher;
				if (watcher === null) return;
				if (watcher.work === work) tracking.drew = true;
				watcher.changed();
			},
			(error: unknown) => {
				const newest = segment.serial === serial;
				if (newest) segment.latest = { error };
				const watcher = segment.watcher;
				if (watcher !== null && (watcher.work === work || newest)) throw watcher.failed(error);
				throw asError(error);
			}
		);
		done.catch(() => {});
		// 준비됨이 기다릴 것을 이미 모았으면(trySettle) 그 뒤의 약속은 모으지 않는다. 그 준비됨이 기다리지 않는 약속이고, 모으면 머무는
		// 프레임마다 끝나지 않는 약속을 돌려주는 장면에서 끝없이 쌓인다. 늦은 거절은 위의 처리가 그 구간의 실패로 보낸다
		if (!work.settling) tracking.pending.add(done);
	};

	/** 올리지 못한 구간(불러오지 못했다, mount 가 던졌다). 이 이동에서 다시 올리지 않고, 그 까닭으로 거절된 약속을 이 구간의 준비로 둔다 */
	const failUnplaced = (work: MoveWork, index: number, reason: Error): void => {
		work.removed.add(index);
		recordFailure(work, reason.message);
		const rejected = Promise.reject(reason);
		rejected.catch(() => {});
		work.tracks.set(index, { pending: new Set([rejected]), gate: null, adopted: false, drew: false });
	};

	/**
	 * 이 이동에서 구간 하나를 불러오기 시작한다. 끝나면 그 이동의 가장 새 프레임을 다시 그린다. 한도(LOAD_TIMEOUT_MS) 안에 끝나지 않으면
	 * 그 불러오기를 그만두게 하고(늦게 온 청크는 버리고 건 장면 스타일은 뗀다) 그 구간을 불러오지 못한 것으로 끝낸다. 준비됨의 한도는
	 * 그린 뒤부터 세므로, 지금 구간을 그리지 못하게 막는 불러오기는 이 한도가 끝낸다. 그 이동을 그만두면 불러오기도 한도도 거둔다
	 */
	const startLoad = (work: MoveWork, draw: SegmentDraw): void => {
		// 이 불러오기만 그만두게 하는 신호. 이동을 그만둘 때와 한도를 넘긴 때에 그만둔다. 다 불러온 뒤에도 이동을 그만두면 이 신호로
		// 알려, 불러 두고 아직 올리지 않은 장면의 스타일을 뗀다(load)
		const limit = new AbortController();
		let end: (fresh: Fresh) => void = () => {};
		const promise = new Promise<Fresh>((resolve) => {
			end = resolve;
		});
		const loading: Loading = { promise, fresh: undefined, used: false };
		work.loads.set(draw.segment.index.value, loading);
		let cancelLimit = (): void => {};
		const giveUp = (): void => {
			cancelLimit();
			limit.abort();
		};
		const finished = (fresh: Fresh): void => {
			// 한도를 넘겨 이미 끝낸 불러오기가 늦게 끝났으면 버린다(그 신호로 그만뒀으므로 거리가 없다)
			if (loading.fresh !== undefined) return;
			cancelLimit();
			loading.fresh = fresh;
			end(fresh);
			present(work);
		};
		cancelLimit = o.effects.after(LOAD_TIMEOUT_MS, () => {
			limit.abort();
			const seconds = LOAD_TIMEOUT_MS / 1000;
			finished({ error: new Error(`장면 ${draw.segment.scene.text} 를 ${seconds}초 안에 불러오지 못했다(장면 청크와 장면 스타일)`) });
		});
		work.job.signal.addEventListener('abort', giveUp, { once: true });
		void load(work.session.message, draw, limit.signal).then(finished);
	};

	/** 불러왔지만 올리지 않은 거리를 버린다. keep 이 참인 구간은 남긴다 */
	const dropLoads = (work: MoveWork, keep: (index: number) => boolean): void => {
		for (const [index, loading] of work.loads) {
			if (loading.used || loading.fresh === undefined || keep(index)) continue;
			loading.used = true;
			dropFresh(loading.fresh);
		}
	};

	/**
	 * 테마를 정하고 이 이동의 테마 판정을 덱에 둔다(알림은 답할 때 answer 가 보낸다). 화면이 같은 deck 과 같은 고른 테마로 서 있으면 그
	 * 테마를 바로 쓰고, 걸기를 뒤에서 다시 돌려 판정만 얻는다(건 테마와 글꼴 판정은 기억돼 있어 다시 기다리지 않는다). 아니면 테마를 걸고
	 * (기다린다) 그 뒤 다시 그린다. 걸다 던지면 이 이동의 실패다. 정해지지 않았으면 false 다
	 */
	const settleTheme = (work: MoveWork): boolean => {
		if (work.themeState === 'known') return true;
		if (work.themeState !== 'unknown') return false;
		const { message, chosen } = work.session;
		const shown = screen !== null && screen.message === message && screen.chosen.is(chosen) ? screen : null;
		const judged = (notices: readonly ThemeNotice[]): void => {
			work.session.verdict = { chosen, notices };
		};
		const failed = (error: unknown): void => {
			if (aborted(work)) return;
			work.noticing = false;
			recordFailure(work, errorMessage(error));
			trySettle(work);
		};
		work.noticing = true;
		if (shown !== null) {
			work.theme = shown.theme;
			work.themeState = 'known';
			void themes.apply(chosen, message.themes, work.job.signal).then((outcome) => {
				if (aborted(work)) return;
				judged(outcome.notices);
				work.noticing = false;
				trySettle(work);
			}, failed);
			return true;
		}
		work.themeState = 'applying';
		void themes.apply(chosen, message.themes, work.job.signal).then(
			(outcome) => {
				if (aborted(work)) return;
				judged(outcome.notices);
				work.theme = outcome.theme;
				work.themeState = 'known';
				work.noticing = false;
				present(work);
			},
			(error: unknown) => {
				if (aborted(work)) return;
				work.themeState = 'failed';
				failed(error);
			}
		);
		return false;
	};

	/**
	 * 이 이동의 가장 새 프레임을 그린다. 테마를 정하고, 화면에 없는 구간을 불러오기 시작하고(같은 이동에서는 한 번만), 지금 구간이 화면에
	 * 있거나 불러와졌으면 그 프레임으로 화면을 바꾼다: 다른 deck 이나 다른 테마면 앞 화면(load 의 장면도)을 거두고 새로 올리고, 셋 밖의
	 * 구간을 거두고, 보일지를 맞추고, 지금 구간부터 남은 구간을 update 하거나(입력이 바뀐 구간, 이 이동에서 처음 그리는 지금 구간) 불러온
	 * 구간을 올린다. 지금 구간을 불러오지 못하면 화면을 바꾸지 않고 그 이동의 실패다. 다 그렸으면 settle 을 시작할 수 있는지 본다
	 */
	const paint = (work: MoveWork): void => {
		if (aborted(work) || !settleTheme(work)) return;
		const { session: current } = work;
		const { message } = current;
		const theme = work.theme;
		const index = currentIndexOf(work);
		const kept = screen !== null && screen.message === message && sameTheme(screen.theme, theme) ? screen : null;
		for (const segmentDraw of work.draws) {
			const i = segmentDraw.segment.index.value;
			if (work.removed.has(i) || kept?.segments.has(i) === true || work.loads.has(i)) continue;
			startLoad(work, segmentDraw);
		}
		const wanted = new Set(work.draws.map((d) => d.segment.index.value));
		if (kept?.segments.has(index) !== true && !work.removed.has(index)) {
			const fresh = work.loads.get(index)?.fresh;
			if (fresh === undefined || fresh === null) return;
			if ('error' in fresh) {
				// 지금 구간을 불러오지 못했으면 화면을 바꾸지 않는다(그리던 화면이 남는다)
				dropLoads(work, () => false);
				recordFailure(work, errorMessage(fresh.error));
				trySettle(work);
				return;
			}
		}
		let target: Screen;
		if (kept === null) {
			o.release();
			clear();
			target = { message, theme, chosen: current.chosen, segments: new Map() };
			screen = target;
		} else {
			target = kept;
			target.chosen = current.chosen;
			for (const [i, segment] of [...target.segments]) if (!wanted.has(i)) removeSegment(i, segment);
			// 남겨 둔 구간의 보일지를 먼저 이 프레임에 맞춘다. 지금 구간의 update 가 바로 던져도 앞 프레임에서 보이던 구간이 보인 채 남지 않는다
			for (const d of work.draws) target.segments.get(d.segment.index.value)?.placed.frame.setVisibility(d.visibility);
		}
		const ordered = [...work.draws].sort((a, b) => Number(b.segment.index.value === index) - Number(a.segment.index.value === index));
		for (const d of ordered) {
			const i = d.segment.index.value;
			// 답한 뒤 그리지 못한 구간은 이 이동에서 그대로 둔다(보일지는 위에서 맞췄다)
			if (work.removed.has(i) || work.broken.has(i)) continue;
			const isCurrent = i === index;
			const shown = target.segments.get(i);
			if (shown !== undefined) {
				if ((isCurrent && !work.currentDrawn) || !sameInput(shown.input, d.input)) {
					let result: void | Promise<void> = undefined;
					let thrown: { readonly error: unknown } | null = null;
					try {
						// 견주는 것은 편 덱의 입력이고, 장면에 넘기는 것은 올릴 때 옮긴 props 다
						result = shown.placed.mounted.update(sceneInputJson(d.input.withProps(shown.props)));
					} catch (error) {
						thrown = { error };
					}
					if (thrown === null) {
						shown.input = d.input;
						shown.held = false;
						updated(work, i, d, shown, result);
						if (target.segments.get(i) === shown) note(shown);
					} else {
						failSegment(work, i, d, shown, thrown.error);
					}
				} else if (!shown.held && !work.tracks.has(i)) {
					// 앞 이동이 그리고 멈추지 못한 구간(그 일이 그만둬졌다). 이 이동이 그 그리기를 이어 기다려 멈춘다
					track(work, i, d, shown, 'kept');
				}
				if (isCurrent) work.currentDrawn = true;
				continue;
			}
			const loading = work.loads.get(i);
			if (loading === undefined || loading.used || loading.fresh === undefined) continue;
			loading.used = true;
			const fresh = loading.fresh;
			if (fresh === null) continue;
			if ('error' in fresh) {
				failUnplaced(work, i, neighborError(d, fresh.error));
				continue;
			}
			if ('prepared' in fresh) fresh.claim();
			try {
				const segment = mount(d, 'prepared' in fresh ? fresh.prepared : fresh.missing, theme, current.timeline);
				target.segments.set(i, segment);
				track(work, i, d, segment, 'mounted');
				if (target.segments.get(i) === segment) note(segment);
			} catch (error) {
				failUnplaced(work, i, isCurrent ? asError(error) : neighborError(d, error));
			}
			if (isCurrent) work.currentDrawn = true;
		}
		dropLoads(work, (i) => wanted.has(i));
		work.painted = true;
		trySettle(work);
	};

	/** 그린다. 그리다 던지면(뜻밖의 결함) 그 이동의 실패로 적는다 */
	const present = (work: MoveWork): void => {
		try {
			paint(work);
		} catch (error) {
			if (aborted(work)) return;
			recordFailure(work, errorMessage(error));
			trySettle(work);
		}
	};

	/**
	 * 끝 답(stop·stop-failed)을 보낸다. 그 답 바로 앞에 지금 고른 테마의 판정이 낸 알림을 보낸다(답마다). 판정이 아직 없거나 다른 테마의
	 * 판정이면 보낼 알림이 없다. 덱을 내리는 실패(fatal)의 답은 이 길로 보내지 않는다
	 */
	const answer = (current: Session, reply: PlayerReplyJson): void => {
		const verdict = current.verdict;
		if (verdict !== null && verdict.chosen.is(current.chosen)) {
			for (const notice of verdict.notices) o.reply(noticeJson(current.message.seq, notice));
		}
		o.reply(reply);
	};

	/**
	 * 재생이 settle 을 냈고 그릴 것을 다 그렸으면 준비됨을 기다린다. 이 이동의 테마 판정이 아직이면 기다린다(답이 판정 뒤에 간다). 이미
	 * 실패했으면 기다리지 않고 실패로 끝낸다. 기다리는 것은 그때 그린 프레임의 구간마다 이 이동이 시작해 아직 끝나지 않은 그리기 전부와,
	 * 아직 불러오는 구간의 불러오기와 올리기다
	 */
	const trySettle = (work: MoveWork): void => {
		if (!work.settleAsked || work.settling || work.answered !== 'none' || aborted(work) || work.noticing) return;
		if (work.failure !== null) {
			work.settling = true;
			finish(work, new SettleFailed(Detail.of(work.failure)));
			return;
		}
		if (!work.painted) return;
		work.settling = true;
		// 이 이동이 시작한 그리기 가운데 지금까지 끝나지 않은 것을 모두 모은다(가는 도중의 프레임에서 시작한 것도). 이 뒤의 프레임(머무는
		// 틱)이 시작하는 그리기는 이 기다림에 더하지 않는다. 더하면 프레임마다 약속을 돌려주는 장면에서 준비됨이 끝없이 밀린다
		const pendings: Promise<unknown>[] = [];
		for (const d of work.draws) {
			const i = d.segment.index.value;
			const tracking = work.tracks.get(i);
			const loading = work.loads.get(i);
			if (tracking !== undefined) pendings.push(...tracking.pending);
			else if (loading !== undefined && loading.fresh === undefined) {
				pendings.push(loading.promise.then(() => Promise.all(work.tracks.get(i)?.pending ?? [])));
			}
		}
		void o.readiness.settle(work.job.move, pendings).then((result) => finish(work, result));
	};

	/**
	 * 준비됨의 결과로 답하고 재생에 넣는다. 이 이동에 적은 실패가 있으면 실패다. 시간 넘김과 실패는 그 자리로 stop-failed 를 답한다(stop 은
	 * 재생이 arrived 를 낼 때 간다. 둘 다 answer 가 알림을 앞에 붙인다). 그만둔 일이면(더 새 이동, 새 deck, 닫기) 답하지도 넣지도 않는다
	 */
	const finish = (work: MoveWork, result: SettleResult): void => {
		if (aborted(work) || session !== work.session) return;
		const outcome = work.failure !== null && !(result instanceof SettleCancelled) ? new SettleFailed(Detail.of(work.failure)) : result;
		work.answered = outcome instanceof SettleFailed ? 'failed' : 'kept';
		const text = settleFailureText(outcome);
		if (text !== null) answer(work.session, stopFailedJson(work.session.message.seq, work.frame.stop, text));
		feed(settledJson(work.move, outcome), work.session);
	};

	// ---------- 재생 ----------

	const stopAuto = (): void => {
		cancelAuto?.();
		cancelAuto = null;
	};

	const stopTicks = (): void => {
		cancelTick?.();
		cancelTick = null;
	};

	/** 앞으로 가는 동안이고 문서가 보이면 다음 프레임에 tick 을 넣게 한다. 아니면 청한 프레임을 거둔다 */
	const schedule = (): void => {
		if (session === null || !ticking || o.effects.hidden()) {
			stopTicks();
			return;
		}
		if (cancelTick !== null) return;
		const target = session;
		cancelTick = o.effects.frame(() => {
			cancelTick = null;
			feed({ tick: o.effects.now() }, target);
		});
	};

	/**
	 * 재생과 무대가 어긋났다. 그리던 일을 그만두게 하고 deck-rejected 로 답한 뒤 덱을 없앤다(그 답의 뜻이 「지금 덱은 없어진다」다.
	 * 허브는 그 뒤 이 덱에 키를 보내지 않는다). 알림은 붙이지 않는다. 화면은 그대로 둔다
	 */
	const fatal = (current: Session, text: string): void => {
		o.begin();
		o.reply(deckRejectedJson(current.message.seq, text));
		forget();
	};

	/**
	 * 프레임 효과를 실행한다. 이동 번호가 바뀌면 새 일을 시작한다(그 사건이 앞으로 가는 사건이었는지를 그 일에 둔다).
	 * 프레임의 값이 맞지 않으면 덱을 없애고 false 다
	 */
	const runFrame = (current: Session, json: FrameJson, forward: boolean): boolean => {
		const frame = readFrame(json);
		if (frame instanceof InvalidValue || stopAt(current.plan, frame.stop) === null) {
			fatal(current, `재생이 낸 프레임의 값이 맞지 않다: ${JSON.stringify(json)}`);
			return false;
		}
		current.place = frame.stop;
		let work = current.work;
		if (work === null || work.move !== json.move) {
			stopAuto();
			work = {
				session: current,
				job: o.begin(),
				move: json.move,
				forward,
				frame,
				draws: [],
				themeState: 'unknown',
				theme: new NoTheme(),
				noticing: false,
				painted: false,
				currentDrawn: false,
				loads: new Map(),
				tracks: new Map(),
				removed: new Set(),
				flowing: new WeakSet(),
				broken: new Set(),
				failure: null,
				settleAsked: false,
				settling: false,
				answered: 'none'
			};
			current.work = work;
		}
		work.frame = frame;
		let raw: number;
		try {
			raw = o.moveProgress(current.timeline, frame.stop.value, frame.t.value);
		} catch (error) {
			recordFailure(work, `진행도를 얻지 못했다: ${errorMessage(error)}`);
			return true;
		}
		const progress = readMoveProgress(raw);
		if (progress instanceof InvalidValue) {
			recordFailure(work, `진행도 포트가 0–1 밖의 진행도를 돌려주었다: ${raw}`);
			return true;
		}
		work.draws = frameSegments(current.plan, frame, progress);
		present(work);
		return true;
	};

	/** 사건 하나를 재생에 넣고 낸 효과를 차례로 실행한다. 그 뒤 tick 을 이어 갈지 정한다 */
	const step = ({ event, session: current }: Fed): void => {
		let result: ReturnType<PlaybackStep>;
		try {
			result = o.stepPlayback(current.state, event);
		} catch (error) {
			fatal(current, `재생이 사건을 받지 못했다: ${errorMessage(error)}`);
			return;
		}
		current.state = result.state;
		// 앞으로 가는 사건: 다음, 자동 진행, 그 뒤의 tick. 그 밖(seek·처음·끝·앞)은 건너뛰기다
		const forward = 'next' in event || 'autoDue' in event || 'tick' in event;
		let drew = false;
		for (const effect of result.effects) {
			if (session !== current) return;
			if ('frame' in effect) {
				if (!runFrame(current, effect.frame, forward)) return;
				drew = true;
			} else if ('settle' in effect) {
				const work = current.work;
				if (work === null || work.move !== effect.settle) continue;
				work.settleAsked = true;
				trySettle(work);
			} else if ('autoAfter' in effect) {
				stopAuto();
				const { move, ms } = effect.autoAfter;
				cancelAuto = o.effects.after(ms, () => {
					cancelAuto = null;
					feed({ autoDue: move }, current);
				});
			} else {
				const at = StopIndex.parse(effect.arrived);
				if (at instanceof InvalidValue) {
					fatal(current, `재생이 낸 닿은 자리가 맞지 않다: ${JSON.stringify(effect.arrived)}`);
					return;
				}
				answer(current, stopJson(current.message.seq, at));
			}
		}
		if (session !== current) return;
		// tick 은 앞으로 가는 동안만 넣는다: 다음·자동 진행이 프레임을 냈거나, tick 이 또 프레임을 냈다. 건너뛰면 멈춘다
		if ('tick' in event) ticking = drew;
		else if (drew) ticking = forward;
		schedule();
	};

	/** 사건을 줄에 넣고, 넣는 중이 아니면 줄이 빌 때까지 넣는다. 지난 덱의 사건은 버린다 */
	const feed = (event: PlaybackEventJson, target: Session): void => {
		queue.push({ event, session: target });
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

	/** 문서가 숨으면 tick 을 멈춘다. 다시 보이면 앞으로 가던 중이었을 때 그 자리로 건너뛴다 */
	const onVisibility = (): void => {
		if (o.effects.hidden()) {
			stopTicks();
			return;
		}
		if (session !== null && ticking) feed({ seek: session.place.value }, session);
	};

	const forget = (): void => {
		session = null;
		ticking = false;
		queue.length = 0;
		stopTicks();
		stopAuto();
		stopListening?.();
		stopListening = null;
	};

	/**
	 * 덱을 편다. deck 메시지의 덱과 장면 메타 목록을 JSON 으로 읽어 받은 그대로 넘긴다. 읽지 못하거나, 펴는 함수가 거절하거나 던지면
	 * (장면 메타 목록의 꼴이 틀리다) 그 까닭으로 거절한다
	 */
	const expand = (message: DeckMessage): { plan: DeckPlan; timeline: TimelineJson } | PlanRejected => {
		const input = readExpanderInput(message.source.deck, message.source.sceneMetas);
		if (input instanceof PlanRejected) return input;
		try {
			const result = o.expandDeck(input.deck, input.scenes);
			const plan = readPlan(result);
			if (plan instanceof PlanRejected) return plan;
			// 거절이 아니면 readPlan 이 읽은 편 덱이다. 진행도 포트에는 받은 JSON 을 그대로 넘긴다
			if ('errors' in result) return new PlanRejected(Detail.of('덱을 펴지 못했다'));
			return { plan, timeline: result };
		} catch (error) {
			return new PlanRejected(Detail.of(`덱을 펴지 못했다: ${errorMessage(error)}`));
		}
	};

	/**
	 * 새 deck: 앞 일을 그만두게 하고 앞 덱을 없앤 뒤, 덱을 펴서 at 과 지금 시각으로 재생을 시작하고 그 자리로 seek 을 넣는다. 펴지 못하거나
	 * 정지 자리가 하나도 없거나 at 이 덱 밖이거나 재생을 시작하지 못하면 deck-rejected 로 답한다(그리던 화면은 그대로 둔다)
	 */
	const open = (message: DeckMessage): void => {
		o.begin();
		forget();
		const expanded = expand(message);
		if (expanded instanceof PlanRejected) {
			o.reply(deckRejectedJson(message.seq, expanded.detail.text));
			return;
		}
		const { plan, timeline } = expanded;
		if (plan.stops.length === 0) {
			o.reply(deckRejectedJson(message.seq, '이 덱에는 정지 자리가 하나도 없다'));
			return;
		}
		if (stopAt(plan, message.at) === null) {
			o.reply(deckRejectedJson(message.seq, `at ${message.at.value} 은 이 덱의 정지 자리(0–${plan.stops.length - 1}) 밖이다`));
			return;
		}
		let state: PlaybackJson;
		try {
			state = o.initialPlayback(timeline, message.at.value, o.effects.now());
		} catch (error) {
			o.reply(deckRejectedJson(message.seq, `재생을 시작하지 못했다: ${errorMessage(error)}`));
			return;
		}
		const opened: Session = { message, plan, timeline, state, chosen: plan.theme, place: message.at, work: null, verdict: null };
		session = opened;
		stopListening = o.effects.onVisibilityChange(onVisibility);
		feed({ seek: message.at.value }, opened);
	};

	return {
		open,
		key: (press) => {
			const current = session;
			if (current === null) return;
			playKey(press, o.keyCommand, (event) => feed(event, current));
		},
		// 고른 테마를 바꾸고 지금 자리(가는 중이면 가던 자리)로 건너뛰어 그 테마로 다시 그린다. key·theme 에는 번호가 없어 덱의 seq 로 답한다
		theme: (change) => {
			const current = session;
			if (current === null) return;
			current.chosen = change.theme;
			feed({ seek: current.place.value }, current);
		},
		forget,
		clear,
		fit: () => {
			for (const segment of screen?.segments.values() ?? []) segment.placed.frame.fit();
		}
	};
}
