import type { Motions } from './animations.client.ts';
import { Detail, Fraction, SegmentIndex, ThemeName, type FontTimeout, type StopIndex } from './deck.values.ts';
import { InvalidValue, Phase, type Mode, type Progress, type SceneProps } from './scene-input.values.ts';
import { stopAt } from './deck.decide.ts';
import { NoTheme, type DeckMessage, type DeckPlan, type ThemeNotice } from './deck.model.ts';
import type { StageEffects } from './effects.client.ts';
import type { FrameTiming, RecordTime, TimingPhase } from './frame-timing.client.ts';
import { readMoveProgress } from './frame.wire.ts';
import type { StageInput } from './load.model.ts';
import { errorMessage, type MissingValueJson, type TransitionJson } from './message.wire.ts';
import type { ViewSource } from './mount.client.ts';
import { LOAD_TIMEOUT_MS } from './place.client.ts';
import type { PendingScene, Readiness } from './ready.client.ts';
import { SettleCancelled, SettleFailed, type SettleResult } from './ready.model.ts';
import type { Ease, MoveProgress, SceneMetaListJson, TimelineJson } from './ports.ts';
import { frameSegments, leavingInput, type Bend } from './segment.decide.ts';
import { ContinueEnter, EnteringLayer, Hidden, LeavingLayer, MorphEnter, NoSource, SegmentDraw, Transition, Visible, type Frame, type SegmentPlan, type Shown } from './segment.model.ts';
import { createSegmentScreen, type Fresh, type Screen, type Segment } from './segment-screen.client.ts';
import { createThemeStyles } from './theme.client.ts';
import { prepareAnchors, type AnchorTransition } from './transition.client.ts';
import { continueSource, fitMismatch } from './transition.decide.ts';

declare const __PH_MORPH__: boolean;
declare const __PH_CONTINUE__: boolean;

// 이동 그리기. 재생의 이동 번호 하나가 낸 프레임들을 화면에 옮기고, 그 이동의 준비됨을 기다려 결과를 알린다. 재생에 사건을 넣고 효과를
// 실행하는 일은 재생 구동(deck-player.client.ts)이 하고, 이 파일은 그 가운데 frame 과 settle 을 받는다. 구간을 불러오고 올리고 거두는
// 손은 띄운 구간(segment-screen.client.ts)이다.
// - 프레임: 이동 번호가 바뀌면 재생 구동이 새 이동을 시작하게 한다(begin). 앞 이동의 일(불러오기, 테마 걸기, 준비됨)을 그만두게 하고
//   새 일을 시작한다. 같은 번호의 프레임은 그 일을 이어 가며, 불러오기를 다시 시작하지 않고 늘 가장 새 프레임을 그린다. 기다릴 것이
//   없으면 그 차례 안에 그린다.
// - settle: 그때 그린 프레임의 모든 구간(앞뒤 구간의 불러오기와 올리기 포함)과 글꼴, 프레임 둘을 기다리고 그 결과를 알린다(settled).
//   취소(더 새 이동이 왔다)는 알리지 않는다.
// 프레임 하나는 구간 셋(지금 구간과 그 앞뒤, 전환 중이면 나가는 구간)으로 그린다. 전환이 없으면 지금 구간만 보이고, 전환 중이면 나가는
// 구간과 들어오는 구간을 겹쳐 놓는다(불투명도와 쌓는 차례. segment.decide.ts 의 frameSegments 가 정한다). 전환의 t 는 timeline 의 이징
// 포트로 굽힌다. 같은 deck 과 같은 테마에서 남는 구간은 다시 올리지 않고 update 하며, 셋 밖의 구간은 destroy 한다. 진행도는 timeline 의
// 진행도 포트로 얻는다.
// 지금 구간을 불러오는 대로 화면을 바꿔 보이고, 새로 드는 앞뒤 구간은 그 뒤 불러오는 대로 숨겨 올린다. 구간마다 장면의 약속이 끝나면
// 무대의 CSS 움직임을 그 구간의 시각에 맞춘다. 모핑의 기준 화면은 준비에 실패해도 거두지 않고 교차시킨다. 장면 청크는 받은
// importChunk 로 불러온다(계산한 import() 는 player.client.ts 한 곳에 있다). 일의 번호와 그만두기(begin)와 준비됨은 플레이어가 가진다.
// update 의 약속에는 부를 때마다 한 번 처리를 건다. 그 결과는 구간에 적어 두고, 그 구간을 맡은 이동이 둔 듣는 쪽으로 알린다.

/** 일 하나: 그 일을 그만두게 하는 신호와 그 일의 번호(준비됨이 이 번호로 묶인다) */
export type Job = { readonly signal: AbortSignal; readonly move: number };

/** 고른 테마 하나를 이 덱의 테마 목록으로 걸어 본 판정: 그때 낸 알림(theme-unavailable·font-unavailable, 낸 차례) */
export type Verdict = { readonly chosen: ThemeName; readonly notices: readonly ThemeNotice[] };

/**
 * 그리는 덱: deck 메시지, 편 덱과 그 JSON(진행도 포트에 넘긴다), 고른 테마, 마지막 테마 판정. 고른 테마는 재생 구동이 바꾸고, 판정은
 * 이동 그리기가 적는다(재생 구동이 끝 답 앞에 그 알림을 붙인다)
 */
export type Showing = {
	readonly message: DeckMessage;
	readonly plan: DeckPlan;
	readonly timeline: TimelineJson;
	readonly metas: SceneMetaListJson;
	chosen: ThemeName;
	verdict: Verdict | null;
};

/**
 * 앞으로 재생하는 동안(forward)에만 시계가 흐른다. 처음·끝·지정 자리로 건너뛸 때(jump)를 뺀 나머지는 도착이 실패하면 보던 무대로
 * 되돌린다. resume 은 숨었던 문서가 다시 보여 가던 자리에 다시 서는 것이다. 발표자가 시킨 이동이 아니다.
 * still 은 편집기가 고른 한 프레임이다. 전환 도중이어도 그 자리에 멈추고, 실패하면 다른 구간의 그림 대신 실패를 알린다.
 */
export type MoveDirection = 'forward' | 'previous' | 'resume' | 'jump' | 'still';

/** 도착이 실패하면 보던 무대로 되돌리는 이동인지 가른다. */
const restorable = (direction: MoveDirection): boolean => direction !== 'jump' && direction !== 'still';

/** 시작한 이동 하나. 재생 구동이 들고 있다가 그 이동의 프레임과 settle 을 넘긴다 */
export type Move = {
	/** 재생의 이동 번호 */
	readonly number: number;
	/** 이 작업은 두 기준 화면을 고정한 전환이다. 전환 없는 프레임에서 도착 작업으로 바꾼다. */
	readonly morphing: boolean;
	preparing(): boolean;
	/** 이 이동의 프레임 하나를 그린다 */
	draw(frame: Frame, tick?: number, progress?: Progress): void;
	/** 재생이 이 이동의 settle 을 냈다. 그릴 것을 다 그리면 준비됨을 기다려 결과를 알린다 */
	settle(): void;
	/** 닿은 자리를 세워 두거나 푼다. 이 이동이 흐르게 한 CSS 움직임을 그린 시각에 멈추고, 풀면 그 시각에서 다시 흐르게 한다 */
	rest(on: boolean): void;
};

export type MoveDrawingOptions = {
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
	moveProgress: MoveProgress;
	/** 전환의 t 를 굽히는 이징 */
	ease: Ease;
	/** 장면에 줄 mode. 문서의 모드가 정한다(embed 는 edit, 발표는 present, 캡처는 capture) */
	sceneMode: Mode;
	onlyCurrent?: boolean;
	readiness: Readiness;
	/** 새 일을 시작한다. 앞 일을 그만두게 하고(앞 이동의 settle 도 취소한다) 새 일을 돌려준다 */
	begin(): Job;
	/** load 길이 올린 장면을 거둔다. 덱의 구간을 화면에 올리는 그때 부른다 */
	release(): void;
	/**
	 * 이동 하나의 준비됨이 끝났다: 준비됨, 시간 넘김, 실패. at 은 그 이동이 마지막으로 그린 프레임의 정지 자리이고, drawn 은 그 자리의
	 * 그림이 화면에 있는지다(앞뒤 구간만 실패했으면 있다). 그만둔 이동(더 새
	 * 이동, 새 deck, 닫기)은 알리지 않는다
	 */
	settled(showing: Showing, move: number, at: StopIndex, result: SettleResult, drawn: boolean): void;
	/**
	 * 이동 하나가 화면을 두었다(그 이동의 프레임 하나를 다 그렸다). 이동마다 많아야 한 번 알린다. 지금 구간을 올리지도 그리지도 못한
	 * 이동은 알리지 않는다(앞뒤 구간만 못 올린 이동은 알린다)
	 */
	placed(showing: Showing, move: number): void;
	/** 실제 전환을 정했다. 허브에 진단을 보내고 대기했던 재생 틱을 다시 건다. */
	transition(report: TransitionJson): void;
	/** 장면이 스스로 화면을 바꿔 걸지 못한 덧씌운 값(missing)이 달라졌다 */
	valuesChanged?(): void;
};

export type MoveDrawing = {
	/**
	 * 앞 이동의 일을 그만두고 주어진 방향으로 이동을 시작한다. frame은 첫 프레임이고 실제 그리기는 돌려준 이동의 draw가 맡는다.
	 */
	begin(showing: Showing, move: number, direction: MoveDirection, frame: Frame): Move;
	/** 편집 중인 덱에서 실제로 올린 구간만 돌려준다. */
	placed(showing: Showing, index: number): Segment | undefined;
	/** 지금 구간의 화면에서 걸지 못한 덧씌운 값. 올린 지금 구간이 없으면 비어 있다 */
	missing(): readonly MissingValueJson[];
	/** 화면에 보이는 구간의 번호. 아무 구간도 보이지 않으면 null 이다 */
	visible(): number | null;
	/** 올린 구간을 모두 거둔다(load 가 장면을 올린다, 닫는다) */
	clear(): void;
	fit(): void;
};

/** 한 번에 띄우는 무대의 수. 이웃을 벗어난 되돌릴 무대도 거두기 전까지 이 수에 든다. */
const MAX_MOUNTED = 3;

/**
 * 같은 구간을 새로 올리는 동안 남겨 두는 옛 무대의 번호. 구간 번호와 겹치지 않는 음수라 이웃을 벗어난 되돌릴 무대와 같은 길로 숨기고
 * 되돌리고 거둔다
 */
const replaced = (index: number): number => ~index;
/** 화면에서 쓰는 번호가 가리키는 덱의 구간 번호 */
const plannedIndex = (index: number): number => (index < 0 ? ~index : index);

/**
 * 지금 구간이 실패하면 되돌릴 무대. input 은 숨기기 직전의 입력이고, 아직 숨기지 않았으면 null 이다. 이미 제대로 보인 지금 구간 자신일
 * 수도 있다. 그때는 거두지 않고 그리기를 마친 마지막 입력으로 세운다
 */
type Fallback = { readonly index: number; readonly segment: Segment; input: StageInput | null };

/** fresh는 불러온 결과다. 자리를 기다리는 동안에는 아직 쓰지 않은 결과이므로 새 이동이 이어받을 수 있다. */
type Loading = {
	readonly consumed: PromiseWithResolvers<void>;
	fresh: Fresh | undefined;
	used: boolean;
	owner: MoveWork;
	cancel(): void;
};
/** 테마: 아직 걸지 않음, 거는 중, 걸었음, 걸다 던짐 */
type ThemeState = 'unknown' | 'applying' | 'known' | 'failed';
/**
 * 이동 하나(재생의 이동 번호 하나)의 일. 같은 번호의 프레임은 이 일을 이어 간다. 이 이동의 테마 판정은 덱(Showing.verdict)에 두고,
 *   알림은 재생 구동이 끝 답(stop·stop-failed)마다 그 답 바로 앞에 보낸다.
 * - noticing: 이 이동의 테마 판정을 아직 기다리는 중이다. 답이 판정 뒤에 가도록 settle 을 기다리게 한다.
 * - painted: 이 이동의 프레임을 한 번이라도 다 그렸다. currentDrawn: 지금 구간을 이 이동에서 그렸다(처음 그릴 때는 입력이 같아도 그린다.
 *   기준 화면으로 가는 이동은 같은 입력의 그리기가 아직 끝나지 않았으면 다시 그리지 않고 그 그리기를 이어 기다린다).
 * - tracks: 구간마다 이 이동이 기다리는 것(Tracking). settle 이 그 가운데 그때까지 끝나지 않은 것을 기다린다.
 * - removed: 이 이동에서 실패해 거둔 구간. 같은 이동의 뒤 프레임은 다시 올리지 않는다. failure 는 이 이동의 첫 실패의 글이다.
 * - flowing: 이 이동에서 움직임을 흐르게 한 구간. 앞으로 가는 동안의 프레임마다 다시 맞추거나 흐르게 하지 않는다.
 * - rested: 닿은 자리를 세워 두었다(Move.rest). 그동안 늦게 끝난 그리기가 건 움직임도 멈춘다.
 * - broken: 화면을 둔 답(stop 으로 이어진 준비됨, 시간 넘김) 뒤에 그리지 못한 구간. 화면은 그대로 두고 이 이동에서는 더 update 하지
 *   않는다. 답으로 알릴 길이 없어 콘솔에 한 번 적는다.
 * - fallback: 지금 구간이 실패하면 되돌릴 무대(advance 가 바꾸거나 놓는다). restored 는 실제로 되돌린 무대다. 그 뒤의 실패로는 거두지
 *   않는다.
 * - answered: 이 이동의 끝 답. 실패로 답한 뒤 실패한 구간은 거두고, 화면을 둔 답 뒤에 실패한 구간은 둔다(broken).
 */
type MoveWork = {
	readonly showing: Showing;
	readonly chosen: ThemeName;
	readonly job: Job;
	readonly move: number;
	readonly direction: MoveDirection;
	fallback: Fallback | null;
	restored: Segment | null;
	readonly morph: AnchorTransition | null;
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
	rested: boolean;
	readonly broken: Set<number>;
	failure: SettleFailed | null;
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
 * - adopted: 이 이동이 그 구간을 그리지 않고 맡았다. 앞 이동이 시작한 가장 새 update 와, 지금 입력을 그린 update 가운데 아직 끝나지
 *   않은 것 모두(segment.drawing)를 이어 기다린다.
 * - drew: 이 이동이 시작한 그리기 가운데 update 까지 끝난 것이 있다(올리기는 update 가 없어 올린 때부터 참이다). 첫 그리기도 끝나
 *   있으면 이 이동의 프레임 하나가 그려진 것이다.
 */
type Tracking = {
	readonly pending: Set<Promise<unknown>>;
	gate: { readonly promise: Promise<void>; resolve(): void; reject(reason: Error): void } | null;
	adopted: boolean;
	drew: boolean;
};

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

/** 앞뒤 구간의 실패. 까닭에 그 구간과 장면, 원래 까닭을 싣는다 */
const neighborError = (planned: SegmentPlan, error: unknown): Error =>
	new Error(`앞뒤 구간 ${planned.index.value}(장면 ${planned.scene.text})이 준비되지 못했다: ${errorMessage(error)}`);

/** 관객이 보는 무대: 다 보이거나 전환으로 들어오는 중이다 */
const onStage = ({ input }: Segment): boolean => input.phase.name === 'active' || input.phase.name === 'entering';
/** 지금 phase 의 그림이 나왔다: 첫 그리기와 매체 준비, 그 phase 로 그린 것 하나가 끝났다 */
const pictured = (segment: Segment): boolean => segment.first === 'done' && segment.preload === 'done' && segment.drawn.input !== null;

/** 장면에 주는 phase는 그대로 두고, 계측에서만 기준 화면·이동·도착 준비·도착 뒤를 가른다. */
function timingPhase(work: MoveWork, draw: SegmentDraw): TimingPhase {
	const phase = draw.input.phase.name;
	if (phase !== 'active') return phase;
	if (work.direction !== 'forward') return 'held';
	if (work.frame.t.value < 1) return 'active';
	return work.answered === 'kept' ? 'dwelling' : 'settling';
}

/** 이동마다 구간을 그린다. 준비 시간은 이미 기다리는 약속이 성공한 곳에서 한 번만 잰다. */
export function createMoveDrawing(o: MoveDrawingOptions): MoveDrawing {
	const doc = o.root.ownerDocument;
	const screen = createSegmentScreen({
		root: o.root,
		view: o.view,
		resolver: o.resolver,
		importChunk: (url) => o.importChunk(url),
		styleLoaded: (link) => o.styleLoaded(link),
		motions: (root) => o.motions(root),
		valuesChanged: () => o.valuesChanged?.()
	});
	const themes = createThemeStyles({
		doc,
		styleLoaded: (link) => o.styleLoaded(link),
		fontLoaded: (link, url) => o.fontLoaded(link, url),
		dropFonts: (link, urls) => o.dropFonts(link, urls),
		after: (ms, done) => o.effects.after(ms, done),
		fontTimeout: o.fontTimeout
	});

	const aborted = (work: MoveWork): boolean => work.job.signal.aborted;

	// 매체와 첫 그리기를 함께 기다리는 동안에도 이미 걸린 CSS 시계는 구간을 따라간다.
	// 기다리는 사이 이동이 바뀌거나 매체 준비가 먼저 끝나도 같은 시계를 이어 쓴다.
	const earlyClocks = new WeakSet<Segment>();

	/** 지금 구간의 번호: 프레임의 정지 자리가 속한 구간. 프레임은 읽을 때 덱 안의 자리인지 보았다 */
	const currentIndexOf = (work: MoveWork): number => stopAt(work.showing.plan, work.frame.stop)?.segment.value ?? -1;

	/** 같은 장면을 여러 구간이 쓰므로 타임라인에서 구간 id를 함께 읽는다. */
	const labelOf = (showing: Showing, current: number, index: number): string => {
		const at = plannedIndex(index);
		const part = at === current ? '지금' : at < current ? '앞' : '뒤';
		const segment = showing.timeline.segments[at];
		return segment === undefined ? `${part} 구간 ${at + 1}` : `${part} 구간 ${segment.id}(장면 ${segment.scene})`;
	};

	/** 캡처와 모핑 모두에서 장면 이름이 중복되면 구간 id로 가린다. */
	const segmentLabel = (work: MoveWork, index: number): string => labelOf(work.showing, currentIndexOf(work), index);

	/** 이 이동의 실패를 적는다. 첫 실패만 남긴다. 그만둔 일이나 이미 답한 이동이면 적지 않는다 */
	const recordFailure = (work: MoveWork, text: string, index?: number, cause = text): void => {
		if (aborted(work) || work.answered !== 'none' || work.failure !== null) return;
		const capture = index === undefined ? Detail.of(text)
			: Detail.of(`${segmentLabel(work, index)}: ${cause}`, work.showing.timeline.segments[plannedIndex(index)]?.id);
		work.failure = new SettleFailed(Detail.of(text), capture);
	};

	/** 이 프레임이 띄우는 구간인지. 되돌릴 무대는 이 밖에 있을 수 있다 */
	const isWanted = (work: MoveWork, index: number): boolean => work.draws.some((draw) => draw.segment.index.value === index);

	/**
	 * 새 이동이 실패하면 되돌릴 무대를 고른다. 보이는 무대의 그림이 나왔으면 그것이다. 같은 구간의 다음 자리로 가면 그 구간 자신이다.
	 * 아직이면 앞 이동의 것을 이어받는다: 도착을 기다리다 다시 넘겨도 마지막으로 제대로 보인 무대로 돌아간다. 바로 그 무대로 가는 중이면
	 * 새 자리를 그리기 전의 입력을 함께 적는다
	 */
	const chooseFallback = (showing: Showing, to: number): Fallback | null => {
		const target = screen.current();
		if (target?.message !== showing.message) return null;
		const old = last?.fallback ?? null;
		const inherited = old === null || !screen.shows(old.index, old.segment) ? null
			: old.index === to ? { ...old, input: old.input ?? old.segment.drawn.input ?? old.segment.input } : old;
		for (const [index, segment] of target.segments) {
			if (!onStage(segment)) continue;
			// 들어오는 중인 도착 자신보다는 앞 이동이 남긴 출발 화면이 마지막으로 제대로 보인 무대다.
			const own = index === to;
			if (!segment.spoiled && pictured(segment) && (!own || inherited === null || segment.input.phase.name === 'active')) {
				return { index, segment, input: own ? segment.drawn.input : null };
			}
			if (inherited !== null) continue;
			if (!own) return { index, segment, input: null };
			// 되돌려 놓고 아직 다시 그리는 중인 무대도 한 번은 제대로 보였다. 다시 그 자리로 가다 실패하면 그 그림에 머문다.
			if (segment.first === 'done' && segment.preload === 'done') return { index, segment, input: segment.input };
		}
		return inherited;
	};

	/** 지금 구간을 그리지 못했다. 되돌릴 무대를 숨기기 직전의 입력으로 다시 보인다. 지금 구간 자신이면 그리기를 마친 마지막 입력이다 */
	const revert = (work: MoveWork): void => {
		const { fallback } = work;
		if (fallback === null || !screen.shows(fallback.index, fallback.segment)) return;
		work.fallback = null;
		work.restored = fallback.segment;
		fallback.segment.spoiled = false;
		dropLoads(work, () => false);
		const { drawn } = fallback.segment;
		const own = fallback.index === currentIndexOf(work) && !drawn.phase.is(Phase.idle()) ? drawn.input : null;
		showOnly(work, fallback.index, own ?? fallback.input);
	};

	/**
	 * 그림이 새로 나왔거나 화면을 두기로 답했으면 되돌릴 무대를 바꾼다. 겹쳐진 전환에서는 나가는 구간의 그림이 나오면 그 구간이 직전
	 * 화면이다. 도착 그림이 나오면 도착 무대 자신이다: 그 뒤에 늦은 약속이 거절돼도 이미 보인 화면을 거두지 않는다. 이렇게 놓은 무대가
	 * 이웃을 벗어나 있거나 그리지 못하는 것이면 거두고, 자리를 기다리던 이웃을 올린다. 성한 이웃이기도 한 무대는 자리를 더 쓰지 않으므로
	 * 답할 때까지 둔다. 건너뛰기와 편집기의 고정 프레임은 되돌리지 않는다
	 */
	const advance = (work: MoveWork): void => {
		if (aborted(work) || !restorable(work.direction) || work.restored !== null) return;
		const { fallback } = work;
		const segments = screen.current()?.segments;
		const near = fallback !== null && !fallback.segment.spoiled && isWanted(work, fallback.index);
		const { transition } = work.frame;
		const leaving = transition instanceof Transition ? segments?.get(transition.from.value) : undefined;
		if (work.answered === 'kept') work.fallback = null;
		else if (transition instanceof Transition && leaving && leaving !== fallback?.segment && leaving.input.phase.name === 'leaving' && pictured(leaving)) {
			work.fallback = { index: transition.from.value, segment: leaving, input: null };
		} else {
			const index = currentIndexOf(work);
			const current = segments?.get(index);
			if (near || !work.currentDrawn || current?.input.phase.name !== 'active' || !pictured(current)) return;
			work.fallback = { index, segment: current, input: null };
		}
		if (fallback === null || near) return;
		screen.remove(fallback.index, fallback.segment);
		if ([...work.loads.values()].some((load) => !load.used && load.fresh)) present(work);
	};

	/**
	 * 구간 하나가 실패했다. 그 구간을 거두고 이 이동에서 다시 올리거나 update 하지 않으며 그 까닭을 적는다. 되돌릴 무대이면 거두지 않는다:
	 * 지금 구간이면 마지막 화면에 세우고, 떠난 구간이면 도착 그림이 나올 때까지 숨겨 둔다. 지금 구간은 원래 까닭, 앞뒤 구간은 그 구간을
	 * 밝힌 까닭이다. 그만둔 일이면 화면을 바꾸지 않는다(더 새 이동이 그 구간을 쓴다). 이미 답한 이동이면 답은 다시 보내지 않고 콘솔에
	 * 적는다(이동·구간마다 한 번): 실패로 답한 이동이면 그 구간도 거둔다(실패한 구간들의 차례가 달라도 남는 구간이 같다). 화면을 둔
	 * 답(stop 으로 이어진 준비됨, 시간 넘김) 뒤면 화면을 바꾸지 않고, 그 이동에서는 그 구간을 더 update 하지 않는다. 되돌린 무대와 이웃을
	 * 벗어난 무대의 실패도 콘솔에만 무대마다 한 번 적는다. 그 무대는 이 이동이 기다리는 화면이 아니다
	 */
	const failSegment = (work: MoveWork, index: number, planned: SegmentPlan, segment: Segment, error: unknown): Error => {
		const isCurrent = index === currentIndexOf(work);
		const reason = isCurrent ? asError(error) : neighborError(planned, error);
		if (aborted(work)) return reason;
		// 기준 그림을 이미 올렸으므로 교차에 쓴다. 활성 입력에서 다시 그릴 때는 일반 실패 규칙으로 돌아간다.
		if (work.morph?.contains(index)) {
			work.broken.add(index);
			work.morph.failed(reason, index);
			return reason;
		}
		// 숨겨 둔 되돌릴 무대는 이 이동이 올릴 이웃이 아니다.
		if (work.restored === segment || !isWanted(work, index) || (segment.spoiled && !isCurrent && !leftBy(work, index))) {
			if (!segment.spoiled) console.error(`되돌릴 구간 ${planned.index.value}(장면 ${planned.scene.text})을 갱신하지 못했다`, reason);
			segment.spoiled = true;
			return reason;
		}
		if (work.answered === 'kept') {
			if (!work.broken.has(index)) {
				work.broken.add(index);
				console.error(`답한 뒤 구간 ${index}(장면 ${planned.scene.text})을 그리지 못해 이 이동에서는 더 update 하지 않는다`, reason);
			}
			return reason;
		}
		if (work.removed.has(index)) return reason;
		work.removed.add(index);
		const last = work.fallback?.segment === segment;
		if (!last) screen.remove(index, segment);
		else if (!isCurrent) retire(work, index, segment);
		if (work.answered === 'failed') {
			console.error(`실패로 답한 뒤 구간 ${index}(장면 ${planned.scene.text})도 그리지 못해 ${last ? '마지막 화면만 둔다' : '거둔다'}`, reason);
		}
		recordFailure(work, reason.message, index, errorMessage(error));
		if (isCurrent) revert(work);
		else if (leftBy(work, index)) {
			// 겹치던 짝이 없어졌다. 들어오던 구간을 밀거나 비친 채로 두면 그만큼 빈 배경이 드러난다.
			const entering = screen.current()?.segments.get(currentIndexOf(work));
			if (entering && onStage(entering)) entering.placed.frame.setVisibility(new Visible());
		}
		return reason;
	};

	/** 이 프레임의 전환에서 나가는 구간인지 */
	const leftBy = ({ frame }: MoveWork, index: number): boolean => frame.transition instanceof Transition && frame.transition.from.value === index;

	/** 이 프레임에서 구간의 모습. 나가던 구간을 거뒀으면 들어오는 구간을 온전히 보인다 */
	const looks = (work: MoveWork, draw: SegmentDraw): Shown => {
		const alone = draw.visibility instanceof EnteringLayer && [...work.removed].some((index) => leftBy(work, index));
		return alone ? new Visible() : draw.visibility;
	};

	/** 앞으로 가는 이동의 지금 구간의 움직임을 흐르게 한다(그 이동에서 한 번) */
	const flow = (work: MoveWork, segment: Segment): void => {
		work.flowing.add(segment);
		screen.flow(segment);
	};

	/** 닿은 자리를 세워 두거나 푼다. 건너뛰거나 그리지 못해 되돌려서 멈춰 있던 구간은 풀어도 흐르지 않는다 */
	const rest = (work: MoveWork, on: boolean): void => {
		work.rested = on;
		for (const segment of screen.current()?.segments.values() ?? []) {
			if (work.flowing.has(segment) && segment !== work.restored) (on ? screen.hold : screen.flow)(segment);
		}
	};

	/** 이 이동이 그 구간에서 따로 기다리던 것(gate)이 다 끝났으면 그 기다림을 푼다 */
	const release = (tracking: Tracking, segment: Segment): void => {
		if (tracking.gate === null || segment.first !== 'done' || segment.preload !== 'done' || (tracking.adopted && (segment.latest !== 'done' || segment.drawing.pending > 0))) return;
		tracking.pending.delete(tracking.gate.promise);
		tracking.gate.resolve();
		tracking.gate = null;
	};

	/**
	 * 이 이동이 구간을 맡는다(올렸다, update 했다, 그리지 않고 이어받았다). 그 구간에 이 이동의 듣는 쪽을 두고, 이 이동이 기다릴 것을
	 * 적는다. 그리기가 끝날 때마다 이 일이 살아 있으면 움직임을 맞춘다:
	 * - 매체를 기다리는 첫 그리기에 이미 CSS 애니메이션이 있으면 준비됨과 따로 움직임을 맞춘다. 그 밖에는 첫 그리기가 끝나야 한다.
	 * - 앞으로 가는 이동의 지금 구간은 이 이동이 시작한 그리기 가운데 어느 것이든 처음 끝난 때 움직임을
	 *   흐르게 한다(flow). 가장 새 그리기가 아니어도 된다. 약속이 다음 프레임보다 늦게 끝나는 장면에서도 그 이동 안에 흐르기 시작한다.
	 *   실패해 되돌린 무대는 앞으로 가는 중이 아니므로 흐르게 하지 않는다.
	 * - 그 밖의 구간은 가장 새 그리기가 끝난 때 그 입력의 시각에 멈춘다(hold). 멈추는 쪽은 마지막 입력의 화면만 뜻이 있다. 같은 입력의
	 *   그리기를 이어받았으면 그 그리기가 다 끝난 때 한 번 더 멈춘다(늦게 끝난 그리기가 건 움직임도 그 시각에 맞춘다).
	 * 거절은 어느 프레임의 약속이든 그 구간의 실패다. 맞추다 던지면 그 이동의 실패로 적는다(화면은 둔다)
	 */
	const track = (work: MoveWork, index: number, planned: SegmentPlan, segment: Segment, drawn: 'mounted' | 'updated' | 'kept'): Tracking => {
		const flows = (): boolean => work.direction === 'forward' && work.morph === null && index === currentIndexOf(work) && work.restored !== segment;
		// 멈추려는 일이 맡은 구간은 멈출 때까지 맞춘 것이 아니다. 그 일이 그만둬지면 옛 시각으로 흐르고 있다. 이미 멈춰 둔 구간(남은
		// 그리기 때문에 이어받았다)은 그 시각에 맞춘 그대로다. 맞추지 않은 것으로 두면 다음에 앞으로 갈 때 다시 맞추며 그 사이의 전환을 끝낸다
		if (!flows() && !segment.held) segment.aligned = false;
		const tracking: Tracking = work.tracks.get(index) ?? { pending: new Set(), gate: null, adopted: drawn === 'kept', drew: false };
		work.tracks.set(index, tracking);
		if (drawn !== 'kept') tracking.adopted = false;
		if (drawn === 'mounted') tracking.drew = true;
		let watcher = segment.watcher;
		if (watcher === null || watcher.owner !== work) {
			watcher = {
				owner: work,
				prepared: () => {
					release(tracking, segment);
					advance(work);
				},
				changed: () => {
					// 화면을 둔 답 뒤에 실패해 그대로 두기로 한 구간(broken)은 옛 약속이 늦게 끝나도 움직임을 건드리지 않는다
					const clockReady = segment.first === 'done' || (segment.first === 'pending' && earlyClocks.has(segment));
					if (!aborted(work) && !work.broken.has(index) && clockReady && screen.shows(index, segment)) {
						try {
							if (flows()) {
								if (tracking.drew && !work.flowing.has(segment)) flow(work, segment);
								if (work.rested && work.flowing.has(segment)) screen.hold(segment);
							} else if (segment.latest === 'done' && (!segment.held || (tracking.adopted && tracking.gate !== null && segment.drawing.pending === 0))) {
								// 이어받은 그리기가 다 끝난 때에는 이미 멈춘 구간도 한 번 더 멈춘다. 가장 새 그리기보다 늦게 끝난 그리기가 건 움직임이 있다
								screen.hold(segment);
								// 첫 그리기가 끝나며 더한 움직임도 멈춰야 한다. 그때까지는 다음 이동도 이 그리기를 이어받는다.
								if (segment.first === 'pending') segment.held = false;
							}
						} catch (error) {
							if (work.morph?.contains(index)) work.morph.failed(error, index);
							else recordFailure(work, errorMessage(error), index);
						}
					}
					release(tracking, segment);
					advance(work);
				},
				failed: (error) => {
					const reason = failSegment(work, index, planned, segment, error);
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
		if (drawn === 'mounted' && segment.preload === 'pending') {
			// 올릴 때의 note와 바로 끝나는 ready를 처리한 뒤 첫 화면을 내기 전에 한 번만 본다.
			void Promise.resolve().then(() => {
				if (segment.first !== 'pending' || segment.seen.size === 0) return;
				earlyClocks.add(segment);
				segment.watcher?.changed();
			});
		}
		// 앞 이동이 본 실패(첫 그리기, 이어받은 가장 새 update)는 이 이동의 실패이기도 하다
		const broken = [segment.first, segment.preload, ...(drawn === 'kept' ? [segment.latest] : [])].find((state) => typeof state === 'object');
		if (broken !== undefined) {
			const rejected = Promise.reject(listening.failed(broken.error));
			rejected.catch(() => {});
			tracking.pending.add(rejected);
			return tracking;
		}
		if (segment.first === 'pending' || segment.preload === 'pending' || (tracking.adopted && (segment.latest === 'pending' || segment.drawing.pending > 0))) {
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
	const updated = (work: MoveWork, index: number, planned: SegmentPlan, segment: Segment, same: boolean, result: void | Promise<void>, record?: RecordTime): void => {
		segment.serial += 1;
		const serial = segment.serial;
		segment.latest = 'pending';
		const drawn: Promise<void> = Promise.resolve(result);
		// 같은 입력을 다시 그렸으면 그 입력의 끝나지 않은 update 에 하나를 더하고, 입력이 바뀌었으면 새로 센다(segment.drawing). 이
		// update 는 시작할 때의 객체에서 빼므로, 입력이 바뀐 뒤 늦게 끝나도 새 입력의 수를 줄이지 않는다
		if (!same) segment.drawing = { pending: 0 };
		const drawing = segment.drawing;
		drawing.pending += 1;
		const { input } = segment;
		if (!segment.drawn.phase.is(input.phase)) segment.drawn = { phase: input.phase, input: null, serial };
		const pictures = segment.drawn;
		const tracking = track(work, index, planned, segment, 'updated');
		const done: Promise<void> = drawn.then(
			() => {
				if (result !== undefined && !aborted(work)) record?.('readyMs');
				tracking.pending.delete(done);
				if (segment.serial === serial) segment.latest = 'done';
				if (pictures.input === null || serial > pictures.serial) {
					pictures.input = input;
					pictures.serial = serial;
				}
				drawing.pending -= 1;
				const watcher = segment.watcher;
				if (watcher === null) return;
				if (watcher.owner === work) tracking.drew = true;
				watcher.changed();
			},
			(error: unknown) => {
				const newest = segment.serial === serial;
				if (newest) segment.latest = { error };
				const waited = segment.drawing === drawing;
				drawing.pending -= 1;
				const watcher = segment.watcher;
				if (watcher !== null && (watcher.owner === work || newest)) throw watcher.failed(error);
				// 더 새 update 가 같은 입력을 다시 그려 대신한 거절이다. 이 그리기를 이어 기다리던 이동(그 구간을 맡은 이동)에는 끝난 것이다
				if (waited) watcher?.changed();
				throw asError(error);
			}
		);
		done.catch(() => {});
		// 준비됨이 기다릴 것을 이미 모았으면(trySettle) 그 뒤의 약속은 모으지 않는다. 그 준비됨이 기다리지 않는 약속이고, 모으면 머무는
		// 프레임마다 끝나지 않는 약속을 돌려주는 장면에서 끝없이 쌓인다. 늦은 거절은 위의 처리가 그 구간의 실패로 보낸다
		if (!work.settling) tracking.pending.add(done);
	};

	/**
	 * 프레임 밖에서 구간을 그 입력으로 그리고 그 시각에 멈춘다. 이미 그 phase 면 again 이 아닌 한 다시 그리지 않는다. 그 실패로 새 이동을
	 * 거부하거나 남긴 화면을 거두지 않는다
	 */
	const turn = (work: MoveWork, index: number, segment: Segment, input: StageInput, again = false): void => {
		const planned = work.showing.plan.segments[plannedIndex(index)];
		if (planned === undefined) return;
		try {
			if (!again && segment.input.phase.is(input.phase)) {
				// 같은 차례에 실패해 아직 숨기지 않은 무대다. 흐르던 CSS 움직임만 그 시각에 멈춘다.
				if (input.phase.name === 'active' && !segment.held) screen.hold(segment);
				return;
			}
			const same = sameInput(segment.input, input);
			const result = screen.update(segment, input);
			segment.input = input;
			updated(work, index, planned, segment, same, result);
			screen.note(segment);
			screen.hold(segment);
		} catch (error) {
			segment.spoiled = true;
			// 바란 phase 는 적어 둔다. 프레임마다 같은 실패를 되풀이하지 않는다.
			segment.input = input;
			console.error(`남긴 구간 ${planned.index.value}의 전환을 끝내지 못했다`, error);
			// 그림은 못 바꿨어도 보이는 채로 남는다. 흐르던 CSS 움직임은 멈춘다.
			screen.hold(segment);
		}
	};

	/** 되돌릴 무대를 숨긴다. 이웃을 벗어났거나 그리지 못해도 도착 그림이 나올 때까지 다른 숨은 구간처럼 idle 로 쉰다. 매체와 움직임도 함께 멈춘다 */
	const retire = (work: MoveWork, index: number, segment: Segment): void => {
		if (work.fallback?.segment === segment) work.fallback.input ??= segment.input;
		if (work.removed.has(index)) segment.spoiled = true;
		segment.placed.frame.setVisibility(new Hidden());
		turn(work, index, segment, segment.input.withPhase(Phase.idle()));
	};

	/** 취소하거나 실패한 전환의 겹침을 끝낸다. 보존할 구간은 그리던 시각에 서며, 별도 이동이나 도착 답을 만들지 않는다. */
	const showOnly = (work: MoveWork, index: number, restore: StageInput | null = null): void => {
		const target = screen.current();
		if (target?.message !== work.showing.message || !target.segments.has(index)) return;
		for (const [i, segment] of target.segments) {
			const shown = i === index;
			segment.placed.frame.setVisibility(shown ? new Visible() : new Hidden());
			const input = (shown && restore ? restore : segment.input).withPhase(shown ? Phase.active() : Phase.idle());
			// 지금 구간을 세울 때는 실패한 그리기가 화면을 바꾸다 말았을 수 있다. phase 가 같아도 마지막으로 성공한 입력으로 다시 그린다.
			turn(work, i, segment, input, shown && restore !== null && i === currentIndexOf(work));
		}
	};

	/**
	 * 도착과 출발을 올릴 자리를 비운다. mount 안에서도 셋을 넘기지 않는다. 이웃을 벗어난 숨은 무대, 다시 올릴 수 있는 이웃, 되돌릴 무대
	 * 차례로 거두고 보이는 무대는 남긴다. 도착의 mount 가 던져도 보던 화면이 있어야 한다
	 */
	const makeRoom = (work: MoveWork, target: Screen, needed: number): void => {
		const spare = target.segments.size + needed - MAX_MOUNTED;
		if (spare <= 0) return;
		const current = currentIndexOf(work);
		const order = (index: number, segment: Segment): number =>
			segment === work.fallback?.segment ? 2 : isWanted(work, index) ? 1 : 0;
		const hidden = [...target.segments]
			.filter(([index, segment]) => index !== current && !leftBy(work, index) && !onStage(segment))
			.sort(([a, x], [b, y]) => order(a, x) - order(b, y));
		for (const [index, segment] of hidden.slice(0, spare)) {
			if (segment === work.fallback?.segment) work.fallback = null;
			screen.remove(index, segment);
			const draw = work.draws.find((d) => d.segment.index.value === index);
			if (draw) startLoad(work, draw);
		}
		if (work.fallback !== null || !restorable(work.direction)) return;
		for (const [index, segment] of target.segments) {
			if (index !== current && onStage(segment)) work.fallback = { index, segment, input: null };
		}
	};

	/** 올리지 못한 구간(불러오지 못했다, mount 가 던졌다). 이 이동에서 다시 올리지 않고, 그 까닭으로 거절된 약속을 이 구간의 준비로 둔다 */
	const failUnplaced = (work: MoveWork, draw: SegmentDraw, error: unknown): void => {
		const index = draw.segment.index.value;
		const reason = index === currentIndexOf(work) ? asError(error) : neighborError(draw.segment, error);
		work.removed.add(index);
		work.morph?.failed(reason, index);
		recordFailure(work, reason.message, index, errorMessage(error));
		const rejected = Promise.reject(reason);
		rejected.catch(() => {});
		work.tracks.set(index, { pending: new Set([rejected]), gate: null, adopted: false, drew: false });
	};

	/**
	 * 청크를 받았어도 mount가 실패할 수 있다. 실제로 올린 구간만 화면과 준비 목록에 넣는다. 그 구간의 옛 무대가 마지막으로 보인 그림이면
	 * 거두지 않고 되돌릴 무대로 옮겨 둔다. 새 무대가 올라온 뒤에도 그 첫 그리기는 거절될 수 있다
	 */
	const mountLoaded = (work: MoveWork, target: Screen, draw: SegmentDraw): boolean => {
		const i = draw.segment.index.value;
		const loading = work.loads.get(i);
		if (!loading || loading.used || !loading.fresh) return false;
		const fresh = loading.fresh;
		const stale = target.segments.get(i);
		if (stale && !onStage(stale) && stale !== work.fallback?.segment) screen.remove(i, stale);
		if (!('error' in fresh) && target.segments.size >= MAX_MOUNTED) return false;
		loading.used = true;
		loading.consumed.resolve();
		if ('error' in fresh) {
			failUnplaced(work, draw, fresh.error);
			return false;
		}
		if ('prepared' in fresh) fresh.claim();
		try {
			const record = o.timing?.start(draw.segment.scene.text, timingPhase(work, draw));
			const segment = screen.mount(draw, 'prepared' in fresh ? fresh.prepared : fresh.missing, work.theme, work.showing.plan, work.showing.timeline, work.showing.metas, record);
			record?.('drawMs');
			if (stale && screen.shows(i, stale)) {
				if (work.direction === 'jump') screen.remove(i, stale);
				else {
					const input = work.fallback?.segment === stale ? work.fallback.input : stale.drawn.input;
					target.segments.delete(i);
					target.segments.set(replaced(i), stale);
					work.fallback = { index: replaced(i), segment: stale, input };
				}
			}
			target.segments.set(i, segment);
			track(work, i, draw.segment, segment, 'mounted');
			if (target.segments.get(i) === segment) screen.note(segment);
			return true;
		} catch (error) {
			failUnplaced(work, draw, error);
			return false;
		}
	};

	/**
	 * 이 이동에서 구간 하나를 불러오기 시작한다. 끝나면 그 이동의 가장 새 프레임을 다시 그린다. 한도(LOAD_TIMEOUT_MS) 안에 끝나지 않으면
	 * 그 불러오기를 그만두게 하고(늦게 온 청크는 버리고 건 장면 스타일은 뗀다) 그 구간을 불러오지 못한 것으로 끝낸다. 준비됨의 한도는
	 * 그린 뒤부터 세므로, 지금 구간을 그리지 못하게 막는 불러오기는 이 한도가 끝낸다. 같은 화면에 남을 구간은 새 이동이 한도까지 이어받고, 나머지는 그만둔다
	 */
	const startLoad = (work: MoveWork, draw: SegmentDraw): void => {
		// 이 불러오기만 그만두게 하는 신호. 이동을 그만둘 때와 한도를 넘긴 때에 그만둔다. 다 불러온 뒤에도 이동을 그만두면 이 신호로
		// 알려, 불러 두고 아직 올리지 않은 장면의 스타일을 뗀다(띄운 구간의 load)
		const limit = new AbortController();
		let cancelLimit = (): void => {};
		const loading: Loading = {
			consumed: Promise.withResolvers<void>(), fresh: undefined, used: false, owner: work,
			cancel: () => {
				cancelLimit();
				limit.abort();
			}
		};
		work.loads.set(draw.segment.index.value, loading);
		const record = o.timing?.start(draw.segment.scene.text, timingPhase(work, draw));
		/** 이어받은 불러오기도 시작한 때의 상태로 한 번만 센다. */
		const finished = (fresh: Fresh): void => {
			// 한도를 넘겨 이미 끝낸 불러오기가 늦게 끝났으면 버린다(그 신호로 그만뒀으므로 거리가 없다)
			if (loading.fresh !== undefined) return;
			if (fresh && 'prepared' in fresh && !limit.signal.aborted) record?.('loadMs');
			cancelLimit();
			loading.fresh = fresh;
			present(loading.owner);
		};
		cancelLimit = o.effects.after(LOAD_TIMEOUT_MS, () => {
			limit.abort();
			const seconds = LOAD_TIMEOUT_MS / 1000;
			finished({ error: new Error(`장면 ${draw.segment.scene.text} 를 ${seconds}초 안에 불러오지 못했다(장면 청크와 장면 스타일)`) });
		});
		work.job.signal.addEventListener('abort', loading.cancel, { once: true });
		void screen.load(work.showing.message, draw, limit.signal).then(finished);
	};

	/** 불러왔지만 올리지 않은 거리를 버린다. keep 이 참인 구간은 남긴다 */
	const dropLoads = (work: MoveWork, keep: (index: number) => boolean): void => {
		for (const [index, loading] of work.loads) {
			if (loading.used || loading.fresh === undefined || keep(index)) continue;
			loading.used = true;
			loading.consumed.resolve();
			screen.drop(loading.fresh);
		}
	};

	/**
	 * 테마를 정하고 이 이동의 테마 판정을 덱에 둔다(알림은 재생 구동이 답할 때 보낸다). 화면이 같은 deck 과 같은 고른 테마로 서 있으면 그
	 * 테마를 바로 쓰고, 걸기를 뒤에서 다시 돌려 판정만 얻는다(건 테마와 글꼴 판정은 기억돼 있어 다시 기다리지 않는다). 아니면 테마를 걸고
	 * (기다린다) 그 뒤 다시 그린다. 걸다 던지면 이 이동의 실패다. 정해지지 않았으면 false 다
	 */
	const settleTheme = (work: MoveWork): boolean => {
		if (work.themeState === 'known') return true;
		if (work.themeState !== 'unknown') return false;
		const { message, chosen } = work.showing;
		const standing = screen.current();
		const shown = standing !== null && standing.message === message && standing.chosen.is(chosen) ? standing : null;
		const judged = (notices: readonly ThemeNotice[]): void => {
			work.showing.verdict = { chosen, notices };
		};
		const failed = (error: unknown): void => {
			if (aborted(work)) return;
			work.noticing = false;
			work.morph?.failed(error);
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
	 * 구간을 거두고, 보일지를 맞추고, 지금 구간부터 남은 구간을 update 하거나(입력이 바뀐 구간, 이 이동에서 처음 그리는 지금 구간. 기준
	 * 화면으로 가는 이동에서 같은 입력의 그리기가 끝나지 않은 지금 구간은 다시 그리지 않고 이어 기다린다) 불러온 구간을 올린다. 지금 구간을 불러오지 못하면 화면을 바꾸지 않고 그 이동의 실패다. 다 그렸으면 settle 을 시작할 수 있는지 본다
	 */
	const paint = (work: MoveWork): void => {
		if (aborted(work) || !settleTheme(work)) return;
		const { showing } = work;
		const { message } = showing;
		const theme = work.theme;
		const index = currentIndexOf(work);
		// 끝내 올리지 못한 장면은 도착할 때도 없다. 앞 화면을 숨기거나 같은 이동에서 다시 받지 않는다.
		if (work.removed.has(index) && work.failure !== null) {
			dropLoads(work, () => false);
			trySettle(work);
			return;
		}
		const standing = screen.current();
		const kept = standing !== null && standing.message === message && sameTheme(standing.theme, theme) ? standing : null;
		/** 이어 쓸 수 있는 무대. 그리지 못한 무대는 새로 올릴 거리를 받는다. 새로 올린 그림이 나올 때까지는 그 그림을 둔다 */
		const reused = (i: number): Segment | undefined => {
			const segment = kept?.segments.get(i);
			return segment?.spoiled && segment !== work.restored ? undefined : segment;
		};
		for (const segmentDraw of work.draws) {
			const i = segmentDraw.segment.index.value;
			if (work.removed.has(i) || reused(i) || work.loads.has(i)) continue;
			startLoad(work, segmentDraw);
		}
		const needsCurrent = !reused(index) && !work.removed.has(index);
		const current = work.loads.get(index)?.fresh;
		if (needsCurrent && current && 'error' in current) {
			work.morph?.failed(current.error, index);
			if (work.morph !== null) work.removed.add(index);
			// 지금 구간을 불러오지 못했으면 화면을 바꾸지 않는다(그리던 화면이 남는다)
			dropLoads(work, () => false);
			recordFailure(work, errorMessage(current.error), index);
			trySettle(work);
			return;
		}
		// 연타하면 화면에 남은 구간과 전환의 출발 구간이 다르다. 겹칠 두 무대를 올릴 때까지 기존 화면과 입력을 둔다.
		// 일반 전환의 시계는 계속 흐른다. 자르기와 도착 프레임에는 나가는 층이 없어 이웃을 기다리지 않는다.
		const leaving = work.frame.transition instanceof Transition && !work.painted
			? work.draws.find((d) => d.visibility instanceof LeavingLayer)
			: undefined;
		const source = leaving && kept?.segments.get(leaving.segment.index.value);
		const waitingForCurrent = needsCurrent && !current;
		if (leaving && source === undefined) {
			const from = leaving.segment.index.value;
			const fresh = work.loads.get(from)?.fresh;
			if (!fresh || work.removed.has(from)) return;
			if ('error' in fresh) {
				// 모핑은 즉시 판정을 끝낸다. 일반 전환에서 도착 청크까지 실패하면 도착 구간의 원인을 알린다.
				if (work.morph !== null || !waitingForCurrent) failUnplaced(work, leaving, fresh.error);
				return;
			}
		}
		// 도착 청크가 없을 때 출발 구간만 leaving으로 놓으면 유일한 무대의 입력이 막힌다.
		if (waitingForCurrent) return;
		const wanted = new Set(work.draws.map((d) => d.segment.index.value));
		/** 이 프레임이 그리지 않고 숨겨 두는 되돌릴 무대. 이웃을 벗어났거나 그리지 못한다 */
		const resting = (i: number, segment: Segment): boolean =>
			segment === work.fallback?.segment && i !== index && (!wanted.has(i) || work.removed.has(i) || (segment.spoiled && !leftBy(work, i)));
		if (kept !== null) makeRoom(work, kept, Number(needsCurrent) + Number(leaving !== undefined && !source));
		// 도착 무대를 이미 미리 띄운 경우에도 출발 무대가 실제로 올라가야 기존 화면을 거둘 수 있다.
		if (kept !== null && leaving && !source) {
			const idle = new SegmentDraw(leaving.segment, leaving.input.withPhase(Phase.idle()), new Hidden(), leaving.pageFrame);
			if (!mountLoaded(work, kept, idle)) return;
		}
		if (needsCurrent && kept !== null) {
			const destination = work.draws.find((draw) => draw.segment.index.value === index);
			if (!destination || !mountLoaded(work, kept, destination)) {
				dropLoads(work, () => false);
				trySettle(work);
				return;
			}
			work.currentDrawn = true;
		}
		let target: Screen;
		if (kept === null) {
			work.fallback = null;
			o.release();
			target = screen.replace(message, theme, showing.chosen);
		} else {
			target = kept;
			target.chosen = showing.chosen;
			for (const [i, segment] of [...target.segments]) {
				if (resting(i, segment)) retire(work, i, segment);
				else if (!wanted.has(i) || (segment.spoiled && i !== index && !leftBy(work, i))) screen.remove(i, segment);
			}
			// 지금 구간을 실제로 올린 뒤에만 앞 무대를 숨기거나 거둔다.
			for (const d of work.draws) {
				const i = d.segment.index.value;
				const shown = target.segments.get(i);
				if (!shown || resting(i, shown)) continue;
				const { frame } = shown.placed;
				frame.setVisibility(looks(work, d));
				// 쪽 틀도 이 프레임의 것으로 맞춘다. 같은 쪽 틀이면 그려 둔 층을 그대로 둔다
				frame.setPageFrame(d.pageFrame);
			}
		}
		const ordered = [...work.draws].sort((a, b) => Number(b.segment.index.value === index) - Number(a.segment.index.value === index));
		for (const d of ordered) {
			const i = d.segment.index.value;
			// 답한 뒤 그리지 못한 구간은 이 이동에서 그대로 둔다(보일지는 위에서 맞췄다)
			if (work.removed.has(i) || work.broken.has(i)) continue;
			const isCurrent = i === index;
			const shown = target.segments.get(i);
			if (shown !== undefined && resting(i, shown)) continue;
			if (shown !== undefined) {
				// 숨긴 이웃은 기준 화면으로 돌아간다. 뒤 프레임의 idle 입력으로 출발 시각을 덮지 않는다.
				if (work.fallback?.segment === shown && d.visibility instanceof Hidden) work.fallback.input ??= shown.input;
				// 모핑 후보가 없으면 나가는 구간을 그리던 시각에서 되감지 않는다(segment.decide.ts 의 leavingInput). 편집기는 고른 시각을 그대로 그린다
				const flowing = work.direction !== 'still' && work.morph === null && d.visibility instanceof LeavingLayer;
				const input = flowing ? leavingInput(shown.input, d.input) : d.input;
				const same = sameInput(shown.input, input);
				// 기준 화면으로 가는 이동(건너뛰기)은 같은 입력의 그리기가 아직 끝나지 않았으면(앞 이동이 같은 자리로 가다 그만둬졌다) 다시
				// 그리지 않는다. 장면은 입력이 같으면 새 약속을 내지 않을 수 있으므로, 다시 그리면 빈 답이 그 그리기를 대신해 준비됨이 그
				// 그리기보다 먼저 끝난다. 아래 갈래가 이어 기다린다. 앞으로 가는 이동은 출발 프레임의 입력이 떠나는 자리의 것과 같아도 다시
				// 그린다: 이어받으면 앞 그리기의 거절이 이 이동의 실패가 되고, 이 이동이 시작한 그리기가 없어 움직임이 도착까지 흐르지 않는다
				// 앞으로 가는 이동이 같은 입력으로 다시 그려 앞 그리기를 대신했어도, 그 입력을 그린 update 가운데 끝나지 않은 것이 있으면
				// (drawing) 이어 기다린다
				const unfinished = work.direction !== 'forward' && same && (shown.first === 'pending' || shown.latest === 'pending' || shown.drawing.pending > 0);
				if ((isCurrent && !work.currentDrawn && !unfinished) || !same) {
					let result: void | Promise<void> = undefined;
					let thrown: { readonly error: unknown } | null = null;
					const record = o.timing?.start(d.segment.scene.text, timingPhase(work, d));
					try {
						// 견주는 것은 편 덱의 입력이고, 장면에 넘기는 것은 올릴 때 옮긴 props 다
						result = screen.update(shown, input);
						record?.('drawMs');
					} catch (error) {
						thrown = { error };
					}
					if (thrown === null) {
						shown.input = input;
						shown.held = false;
						updated(work, i, d.segment, shown, same, result, record);
						if (target.segments.get(i) === shown) screen.note(shown);
					} else {
						failSegment(work, i, d.segment, shown, thrown.error);
					}
				} else if ((!shown.held || unfinished || shown.preload !== 'done') && !work.tracks.has(i)) {
					// 앞 이동이 그리고 멈추지 못한 구간(그 일이 그만둬졌다), 또는 같은 입력을 그리다 만 지금 구간. 이 이동이 그 그리기를 이어
					// 기다려 멈춘다. 가장 새 그리기가 끝나 움직임을 이미 멈춘 구간도, 같은 입력의 더 앞선 그리기가 남아 있으면 이어 기다린다
					track(work, i, d.segment, shown, 'kept');
				}
				if (isCurrent && work.removed.has(index)) {
					trySettle(work);
					return;
				}
				if (isCurrent) work.currentDrawn = true;
				continue;
			}
			if (mountLoaded(work, target, d) && isCurrent) work.currentDrawn = true;
		}
		dropLoads(work, (i) => wanted.has(i));
		if (work.morph !== null) {
			for (const [i, segment] of target.segments) {
				work.morph.painted(i, segment, work.tracks.get(i)?.pending ?? []);
			}
			// 편집기의 정지 전환은 도착 프레임으로 넘어가지 않는다. 두 기준 화면 자체가 끝 그림이다.
			if (work.direction === 'still' && target.segments.has(index)) work.painted = true;
		} else if (!work.painted) {
			work.painted = true;
			// 지금 구간을 올리지도 그리지도 못했으면(mount 나 update 가 던졌다) 화면을 둔 것이 아니다. 그 이동은 준비되지 못한 것으로 끝난다
			if (!work.removed.has(index)) o.placed(showing, work.move);
		}
		advance(work);
		trySettle(work);
	};

	/** 그린다. 그리다 던지면(뜻밖의 결함) 그 이동의 실패로 적는다 */
	const present = (work: MoveWork): void => {
		try {
			paint(work);
		} catch (error) {
			if (aborted(work)) return;
			work.morph?.failed(error);
			recordFailure(work, errorMessage(error));
			trySettle(work);
		}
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
			finish(work, work.failure);
			return;
		}
		if (!work.painted) return;
		work.settling = true;
		// 이 이동이 시작한 그리기 가운데 지금까지 끝나지 않은 것을 모두 모은다(가는 도중의 프레임에서 시작한 것도). 이 뒤의 프레임(머무는
		// 틱)이 시작하는 그리기는 이 기다림에 더하지 않는다. 더하면 프레임마다 약속을 돌려주는 장면에서 준비됨이 끝없이 밀린다
		const pendings: PendingScene[] = [];
		for (const d of work.draws) {
			const i = d.segment.index.value;
			// 정지 모핑의 두 기준 그림은 prepareAnchors가 기다리고, 준비 실패도 이미 교차로 판정했다.
			if (work.direction === 'still' && work.morph?.contains(i)) continue;
			const tracking = work.tracks.get(i);
			const loading = work.loads.get(i);
			const segment = segmentLabel(work, i);
			const segmentId = work.showing.timeline.segments[i]?.id;
			if (tracking !== undefined) {
				for (const promise of tracking.pending) pendings.push({ segment, segmentId, promise });
			} else if (loading !== undefined && !loading.used) {
				// 청크와 스타일이 도착해도 아직 자리가 없을 수 있다. 실제로 올린 뒤의 첫 준비까지 기다린다.
				pendings.push({ segment, segmentId, promise: loading.consumed.promise.then(() => Promise.all(work.tracks.get(i)?.pending ?? [])) });
			}
		}
		void o.readiness.settle(work.job.move, pendings).then((result) => finish(work, result));
	};

	/**
	 * 준비됨의 결과를 이 이동의 끝 답으로 적고 알린다. 이 이동에 적은 실패가 있으면 실패다. 그만둔 일이면(더 새 이동, 새 deck, 닫기)
	 * 적지도 알리지도 않는다
	 */
	const finish = (work: MoveWork, result: SettleResult): void => {
		if (aborted(work)) return;
		const outcome = work.failure !== null && !(result instanceof SettleCancelled) ? work.failure : result;
		work.answered = outcome instanceof SettleFailed ? 'failed' : 'kept';
		advance(work);
		const drawn = work.currentDrawn && work.restored === null && !work.removed.has(currentIndexOf(work));
		o.settled(work.showing, work.move, work.frame.stop, outcome, drawn);
	};

	/**
	 * 이 이동의 프레임 하나를 그린다. 진행도 포트로 지금 구간의 진행도를 얻어 구간 셋과 그 모습을 정하고 그린다. 진행도를 얻지 못하거나
	 * 전환의 t 를 굽히지 못하면 그 프레임을 그리지 않고 그 이동의 실패로 적는다.
	 * 전환의 t 는 이징 포트로 굽힌다. 포트가 0–1 밖의 값을 돌려주면(넘치는 곡선) 0–1 로 잘라 쓴다: 불투명도는 그 밖의 값을 갖지 못한다.
	 * 포트가 던지거나 유한한 수가 아닌 값을 돌려주면 굽히지 못한 것이다
	 */
	const draw = (work: MoveWork, frame: Frame, tick?: number, selected?: Progress): void => {
		work.frame = frame;
		let raw: number;
		try {
			raw = selected?.value ?? o.moveProgress(work.showing.timeline, frame.stop.value, frame.t.value);
		} catch (error) {
			work.morph?.failed(error);
			recordFailure(work, `진행도를 얻지 못했다: ${errorMessage(error)}`);
			return;
		}
		const progress = readMoveProgress(raw);
		if (progress instanceof InvalidValue) {
			work.morph?.failed(new Error('진행도 오류'));
			recordFailure(work, `진행도 포트가 0–1 밖의 진행도를 돌려주었다: ${raw}`);
			return;
		}
		// 굽히지 못한 까닭. 굽힘은 프레임마다 많아야 한 번 불린다
		const unbent: string[] = [];
		const bend: Bend = (ease, t) => {
			let bent: number;
			try {
				bent = o.ease(ease.text, t.value);
			} catch (error) {
				unbent.push(`전환의 이징을 얻지 못했다: ${errorMessage(error)}`);
				return t;
			}
			const clamped = Fraction.clamped(bent);
			if (clamped instanceof InvalidValue) {
				unbent.push(`이징 포트가 유한한 수가 아닌 값을 돌려주었다: ${String(bent)}`);
				return t;
			}
			return clamped;
		};
		const draws = frameSegments(work.showing.plan, frame, progress, bend, o.sceneMode);
		const why = unbent[0];
		if (why !== undefined) {
			work.morph?.failed(new Error(why));
			recordFailure(work, why);
			return;
		}
		// 전체 비교와 한 장만 찍을 때는 숨은 이웃을 불러오기 전에 뺀다. 이웃의 매체 실패로 지금 장면까지 놓치지 않는다.
		// 전환으로 겹쳐 보이는 층은 남긴다.
		work.draws = o.onlyCurrent ? draws.filter((draw) => !(draw.visibility instanceof Hidden)) : draws;
		present(work);
		// 한 틱에는 주 장면 하나만 센다. 모핑은 두 그림을 고정해 update가 없어도 프레임은 흐른다.
		if (o.timing) {
			const index = currentIndexOf(work);
			const current = draws.find((d) => d.segment.index.value === index);
			const shown = screen.current()?.segments.get(index);
			if (tick === undefined || !current || !work.currentDrawn || shown?.first !== 'done' ||
				work.failure || work.broken.has(index) || work.answered === 'failed' || work.morph?.waiting()) {
				o.timing.pause();
			} else {
				o.timing.tick(tick, current.segment.scene.text, timingPhase(work, current));
			}
		}
		if (work.morph !== null) {
			// 모핑의 두 배경은 교차다. 들어오는 쪽의 불투명도에 이징을 한 번 거친 값이 그대로 있다.
			const layer = draws.find((draw) => draw.visibility instanceof EnteringLayer)?.visibility;
			if (layer instanceof EnteringLayer) work.morph.draw(layer.opacity);
		}
	};

	// 새 이동도 쓰는 구간이면 청크와 스타일을 다시 받지 않는다. 앞 신호를 끊은 뒤에만 begin 으로 앞 이동을 취소한다.
	// 끝나는 쪽은 그때의 소유자가 마지막으로 받은 프레임을 그린다. 앞 구간이 실패했어도 같은 이동의 도착 청크는 이어 쓴다.
	let last: MoveWork | null = null;
	const takeLoads = (showing: Showing, frame: Frame, move: number): Map<number, Loading> => {
		const loads = new Map<number, Loading>();
		const previous = last;
		const current = stopAt(showing.plan, frame.stop);
		if (previous === null || previous.showing !== showing || aborted(previous) || current === null ||
			!previous.chosen.is(showing.chosen) || previous.removed.has(current.segment.value)) return loads;
		if (previous.failure !== null && previous.move !== move) return loads;
		for (const [index, load] of previous.loads) {
			if (load.used || load.fresh === null || (load.fresh !== undefined && 'error' in load.fresh)) continue;
			const leaving = frame.transition instanceof Transition && frame.transition.from.value === index;
			if (!leaving && Math.abs(index - current.segment.value) > 1) continue;
			previous.job.signal.removeEventListener('abort', load.cancel);
			loads.set(index, load);
		}
		return loads;
	};

	/** 전환의 첫 프레임에 선언 짝을 판정한다. 모핑 후보가 있을 때만 두 기준 그림을 기다린다. */
	const beginTransition = (showing: Showing, frame: Frame, move: number, job: Job): AnchorTransition | null => {
		if (!(frame.transition instanceof Transition)) return null;
		const to = stopAt(showing.plan, frame.stop)?.segment.value;
		if (to === undefined) return null;
		const segment = showing.plan.segments[to];
		const planned = showing.timeline.segments[to];
		if (!segment || !planned) return null;
		const { enter } = segment.entrance;
		const seq = showing.message.seq.value;
		if ((typeof __PH_CONTINUE__ === 'undefined' || __PH_CONTINUE__) && enter instanceof ContinueEnter) {
			const fallback = continueSource(showing.plan, segment) instanceof NoSource;
			const { continueFrom } = segment.entrance;
			const refit = continueFrom instanceof SegmentIndex ? fitMismatch(showing.plan, continueFrom, segment)?.text : undefined;
			o.transition({
				type: 'transition', seq, move, segment: planned.id, requested: 'continue', actual: fallback ? 'crossfade' : 'continue',
				matched: [], excluded: [], reason: fallback ? refit ?? planned.warnings[0] ?? '이어 갈 원본과 씨앗이 맞지 않는다' : null
			});
		}
		if ((typeof __PH_MORPH__ === 'undefined' || __PH_MORPH__) && enter instanceof MorphEnter) {
			const refit = fitMismatch(showing.plan, frame.transition.from, segment);
			if (refit !== null || enter.candidates.length === 0) {
				o.transition({
					type: 'transition', seq, move, segment: planned.id, requested: 'morph', actual: 'crossfade',
					matched: [], excluded: [], reason: refit?.text ?? '두 슬라이드에 이어질 요소가 없다'
				});
				return null;
			}
			return prepareAnchors({
				job, readiness: o.readiness, from: frame.transition.from.value, to, candidates: enter.candidates,
				hold: (segment) => screen.hold(segment),
				label: (index) => labelOf(showing, to, index),
				resume: (choice) => o.transition({ type: 'transition', seq, move, segment: planned.id, requested: 'morph', ...choice })
			});
		}
		return null;
	};

	return {
		begin: (showing, move, direction, frame) => {
			// 준비를 위해 이미 올린 화면의 거절은 교차로 처리했다. 올리지 못한 구간의 실패는 같은 이동의 도착에 넘긴다.
			const failed = last !== null && last.morph !== null && last.showing === showing && last.move === move && !aborted(last)
				? last.failure
				: null;
			const removed = failed === null ? new Set<number>() : new Set(last?.removed);
			const loads = takeLoads(showing, frame, move);
			const previous = last !== null && last.showing === showing && !aborted(last) ? last : null;
			const next = stopAt(showing.plan, frame.stop);
			const fallback = !restorable(direction) || next === null ? null : chooseFallback(showing, next.segment.value);
			const job = o.begin();
			// 앞 전환의 합성을 거둔 뒤 후속 청크를 기다린다면, 두 원본을 전환 중간의 불투명도로 남기지 않는다.
			const target = screen.current();
			if (previous?.frame.transition instanceof Transition && target && next && !target.segments.has(next.segment.value)) {
				const entered = currentIndexOf(previous);
				if (target.segments.get(entered)?.input.phase.name === 'entering') showOnly(previous, entered);
			}
			const morph = beginTransition(showing, frame, move, job);
			const work: MoveWork = {
				showing,
				morph,
				fallback,
				restored: null,
				chosen: showing.chosen,
				job,
				move,
				direction,
				frame,
				draws: [],
				themeState: 'unknown',
				theme: new NoTheme(),
				noticing: false,
				painted: false,
				currentDrawn: false,
				loads,
				tracks: new Map(),
				removed,
				flowing: new WeakSet(),
				rested: false,
				broken: new Set(),
				failure: failed,
				settleAsked: false,
				settling: false,
				answered: 'none'
			};
			last = work;
			for (const loading of loads.values()) {
				loading.owner = work;
				work.job.signal.addEventListener('abort', loading.cancel, { once: true });
			}
			return {
				number: move,
				morphing: morph !== null,
				preparing: () => morph?.waiting() ?? false,
				draw: (next, tick, progress) => draw(work, next, tick, progress),
				settle: () => {
					work.settleAsked = true;
					trySettle(work);
				},
				rest: (on) => rest(work, on)
			};
		},
		placed: (showing, index) => {
			const current = screen.current();
			return current?.message === showing.message ? current.segments.get(index) : undefined;
		},
		missing: () => {
			const segment = last === null ? undefined : screen.current()?.segments.get(currentIndexOf(last));
			return segment?.placed.frame.missing() ?? [];
		},
		visible: () => {
			const shown = [...screen.current()?.segments ?? []].find(([, segment]) => onStage(segment));
			return shown === undefined ? null : plannedIndex(shown[0]);
		},
		clear: () => {
			last = null;
			screen.clear();
		},
		fit: () => {
			screen.fit();
			last?.morph?.fit();
		}
	};
}
