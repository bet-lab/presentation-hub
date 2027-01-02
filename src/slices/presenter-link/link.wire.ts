// 두 창 사이의 경계. 원시 JSON 과 주소 해시를 도메인 클래스로 바꾸고 되돌린다.
// 메시지 형식은 종류 문자열을 가진 JSON 이다(Handbook 「발표 화면과 발표자 보기 통신 프로토콜」).
import * as v from 'valibot';
import { Command, CoverBlack, CoverWhite, EnterFullscreen, ExitFullscreen, GoTo, PauseLoop, ResumeLoop, EndLoop, Next, Prev, ResetClock, SelectTool, ZoomAim, ZoomOut, ZoomTo } from './command.model.ts';
import {
	Ack,
	Bye,
	Claim,
	FullscreenOff,
	FullscreenOn,
	CommandMessage,
	CoveredBlack,
	CoveredWhite,
	Found,
	Hello,
	InvalidMessage,
	LateClaim,
	LoadFailed,
	Loading,
	Looping,
	LoopPaused,
	MediaUnread,
	NoRole,
	StageGone,
	Offer,
	PictureBlank,
	PictureKept,
	PresenterRole,
	PresenterState,
	Seek,
	StageRole,
	StateMessage,
	Taken,
	TraceMessage,
	Unseen
} from './message.model.ts';
import {
	ClockWaiting,
	LoopInterval,
	CommandSeq,
	DrawingTool,
	TraceAction,
	TracePoint,
	DeckInput,
	DeckScreen,
	Elapsed,
	InvalidId,
	InvalidNumber,
	InvalidToken,
	RestartId,
	Revision,
	SceneTime,
	SeenSpot,
	SessionToken,
	StopIndex,
	WindowId,
	ZoomArea,
	ZoomTurn
} from './session.values.ts';

// ---------- 메시지 ----------

const UnseenShape = v.object({ at: v.number(), failed: v.boolean(), next: v.nullable(v.number()), blank: v.boolean() });

const ZoomShape = v.object({ x: v.number(), y: v.number(), w: v.number(), h: v.number() });

const ToolShape = v.picklist(['off', 'laser', 'pen']);
const coordinate = v.pipe(v.number(), v.finite(), v.minValue(0));
const PointShape = v.object({ x: coordinate, y: coordinate });
const TraceShape = v.variant('kind', [
	v.object({ kind: v.literal('laser'), point: v.nullable(PointShape) }),
	v.object({ kind: v.picklist(['start', 'add']), points: v.pipe(v.array(PointShape), v.minLength(1)) }),
	v.object({ kind: v.picklist(['end', 'undo', 'clear', 'keep']) })
]);
export type Trace = v.InferOutput<typeof TraceShape>;

export const traceJson = (m: TraceMessage): Trace => {
	const kind = m.action.value;
	if (kind === 'laser') return { kind, point: m.points[0] ?? null };
	if (kind === 'start' || kind === 'add') return { kind, points: m.points };
	return { kind };
};
export const traceMessage = (win: WindowId | null, restart: RestartId, turn: ZoomTurn, data: Trace): TraceMessage => {
	const points = 'points' in data ? data.points : data.kind === 'laser' && data.point ? [data.point] : [];
	return new TraceMessage(win, restart, turn, TraceAction.of(data.kind), points.map(({ x, y }) => TracePoint.of(x, y)));
};

const StateShape = v.object({
	restart: v.string(),
	rev: v.number(),
	at: v.number(),
	sourceAt: v.optional(v.number()),
	total: v.number(),
	// 아직 재지 않는다. 그때 elapsedMs 는 0 이라, 이 칸을 모르는 앞 문서도 상태를 읽는다
	clockWaiting: v.optional(v.literal(true)),
	looping: v.optional(v.literal(true)),
	loopSeconds: v.optional(v.number()),
	loopPaused: v.optional(v.literal(true)),
	time: v.number(),
	elapsedMs: v.number(),
	input: v.optional(v.string()),
	screen: v.optional(v.string()),
	cover: v.optional(v.picklist(['black', 'white'])),
	unseen: v.optional(UnseenShape),
	zoom: v.optional(ZoomShape),
	zoomTurn: v.optional(v.number()),
	tool: v.optional(ToolShape),
	fullscreen: v.optional(v.picklist(['on', 'off'])),
	mediaUnread: v.optional(v.literal(true)),
	spot: v.optional(v.object({ id: v.string(), progress: v.number(), from: v.optional(v.number()) }))
});

const sender = { win: v.string(), seq: v.number(), restart: v.string() };
const turn = v.optional(v.number());

const CommandShape = v.variant('kind', [
	v.object({ ...sender, kind: v.literal('enterFullscreen') }),
	v.object({ ...sender, kind: v.literal('exitFullscreen') }),
	v.object({ ...sender, kind: v.literal('tool'), tool: ToolShape, turn: v.number() }),
	v.object({ ...sender, kind: v.literal('pauseLoop') }),
	v.object({ ...sender, kind: v.literal('resumeLoop') }),
	v.object({ ...sender, kind: v.literal('endLoop') }),
	v.object({ ...sender, kind: v.literal('next') }),
	v.object({ ...sender, kind: v.literal('prev') }),
	v.object({ ...sender, kind: v.literal('goto'), at: v.number() }),
	v.object({ ...sender, kind: v.literal('resetClock') }),
	v.object({ ...sender, kind: v.literal('coverBlack') }),
	v.object({ ...sender, kind: v.literal('coverWhite') }),
	v.object({ ...sender, kind: v.literal('aim'), at: v.number(), turn }),
	v.object({ ...sender, kind: v.literal('zoom'), at: v.number(), area: ZoomShape, turn }),
	v.object({ ...sender, kind: v.literal('unzoom'), turn })
]);

const MessageShape = v.variant('t', [
	v.object({ t: v.literal('trace'), win: v.nullable(v.string()), restart: v.string(), turn: v.number(), data: TraceShape }),
	v.object({ t: v.literal('ack') }),
	v.object({ t: v.literal('hello'), win: v.string() }),
	v.object({ t: v.literal('bye'), win: v.string() }),
	v.object({ t: v.literal('gone'), restart: v.string() }),
	v.object({ t: v.literal('state'), state: StateShape }),
	v.object({ t: v.literal('cmd'), cmd: CommandShape })
]);

const OfferShape = v.object({ ph: v.literal('presenter-link'), v: v.literal(1), token: v.string() });

type StateWire = v.InferOutput<typeof StateShape>;
type CommandWire = v.InferOutput<typeof CommandShape>;

/** 그림이 나오지 않은 자리를 읽는다 */
export const readUnseen = (raw: v.InferOutput<typeof UnseenShape>): Unseen | InvalidNumber => {
	const at = StopIndex.parse(raw.at);
	const next = raw.next === null ? null : StopIndex.parse(raw.next);
	if (at instanceof InvalidNumber) return at;
	if (next instanceof InvalidNumber) return next;
	return new Unseen(at, raw.failed ? new LoadFailed() : new Loading(), next, raw.blank ? new PictureBlank() : new PictureKept());
};

/** 화면을 가린 색을 읽는다. 없으면 가리지 않았다 */
export const readCover = (raw: StateWire['cover']): CoveredBlack | CoveredWhite | null => {
	if (raw === undefined) return null;
	return raw === 'black' ? new CoveredBlack() : new CoveredWhite();
};

/** 화면을 가린 색을 JSON 의 칸으로. 가리지 않았으면 칸이 없다 */
export const coverJson = (cover: CoveredBlack | CoveredWhite | null): { cover?: 'black' | 'white' } =>
	cover === null ? {} : { cover: cover instanceof CoveredBlack ? 'black' : 'white' };

/** 확대의 차례를 읽는다. 차례를 모르는 앞 문서의 것이면 null 이다 */
export const readTurn = (raw: number | undefined): ZoomTurn | InvalidNumber | null => (raw === undefined ? null : ZoomTurn.parse(raw));

type LoopFields = Pick<StateWire, 'looping' | 'loopSeconds' | 'loopPaused'>;

export const readLoop = (raw: LoopFields): Looping | InvalidNumber | null => {
	if (!raw.looping) return raw.loopSeconds === undefined && !raw.loopPaused ? null : new InvalidNumber();
	const interval = raw.loopSeconds === undefined ? null : LoopInterval.parse(raw.loopSeconds);
	if (interval instanceof InvalidNumber) return interval;
	return new Looping(interval, raw.loopPaused ? new LoopPaused() : null);
};

export const loopJson = (loop: Looping | null): LoopFields => loop === null ? {} : {
	looping: true,
	...(loop.interval && { loopSeconds: loop.interval.seconds }),
	...(loop.paused && { loopPaused: true })
};

export const readFullscreen = (mode: StateWire['fullscreen']) =>
	mode === undefined ? null : mode === 'on' ? new FullscreenOn() : new FullscreenOff();

export const fullscreenJson = (mode: PresenterState['fullscreen']): { fullscreen?: 'on' | 'off' } =>
	mode === null ? {} : { fullscreen: mode instanceof FullscreenOn ? 'on' : 'off' };

/** 입력 판이 없는 상태도 기존 운반에서 받는다. 명시한 값이 잘못되면 상태 전체를 버린다. */
const readState = (raw: StateWire): PresenterState | InvalidMessage => {
	const restart = RestartId.parse(raw.restart);
	const rev = Revision.parse(raw.rev);
	const at = StopIndex.parse(raw.at);
	const sourceAt = raw.sourceAt === undefined ? null : StopIndex.parse(raw.sourceAt);
	if (sourceAt instanceof InvalidNumber) return new InvalidMessage();
	const total = StopIndex.parse(raw.total);
	const time = SceneTime.parse(raw.time);
	const elapsed = raw.clockWaiting === true ? new ClockWaiting() : Elapsed.parse(raw.elapsedMs);
	const input = raw.input === undefined ? null : DeckInput.parse(raw.input);
	const screen = raw.screen === undefined ? null : DeckScreen.parse(raw.screen);
	if (restart instanceof InvalidId || input instanceof InvalidId || screen instanceof InvalidId) return new InvalidMessage();
	if (rev instanceof InvalidNumber || at instanceof InvalidNumber || total instanceof InvalidNumber) {
		return new InvalidMessage();
	}
	if (time instanceof InvalidNumber || elapsed instanceof InvalidNumber) return new InvalidMessage();
	const spot = raw.spot === undefined ? null : SeenSpot.parse(raw.spot, at);
	if (spot instanceof InvalidNumber) return new InvalidMessage();
	const unseen = raw.unseen === undefined ? null : readUnseen(raw.unseen);
	if (unseen instanceof InvalidNumber) return new InvalidMessage();
	const zoom = raw.zoom === undefined ? null : ZoomArea.parse(raw.zoom);
	const turn = readTurn(raw.zoomTurn);
	const loop = readLoop(raw);
	if (loop instanceof InvalidNumber) return new InvalidMessage();
	if (zoom instanceof InvalidNumber || turn instanceof InvalidNumber) return new InvalidMessage();
	return new PresenterState(
		restart, rev, at, total, time, elapsed, input, readCover(raw.cover), unseen, spot, screen, raw.mediaUnread ? new MediaUnread() : null, zoom, turn, sourceAt, raw.tool ? DrawingTool.of(raw.tool) : null,
		loop, readFullscreen(raw.fullscreen)
	);
};

const readCommand = (raw: CommandWire): Command | InvalidMessage => {
	const win = WindowId.parse(raw.win);
	const seq = CommandSeq.parse(raw.seq);
	const restart = RestartId.parse(raw.restart);
	if (win instanceof InvalidId || restart instanceof InvalidId || seq instanceof InvalidNumber) {
		return new InvalidMessage();
	}
	switch (raw.kind) {
		case 'enterFullscreen':
			return new Command(win, seq, restart, new EnterFullscreen());
		case 'exitFullscreen':
			return new Command(win, seq, restart, new ExitFullscreen());
		case 'tool': {
			const turn = ZoomTurn.parse(raw.turn);
			return turn instanceof InvalidNumber ? new InvalidMessage() : new Command(win, seq, restart, new SelectTool(DrawingTool.of(raw.tool), turn));
		}
		case 'next':
			return new Command(win, seq, restart, new Next());
		case 'prev':
			return new Command(win, seq, restart, new Prev());
		case 'pauseLoop':
			return new Command(win, seq, restart, new PauseLoop());
		case 'resumeLoop':
			return new Command(win, seq, restart, new ResumeLoop());
		case 'endLoop':
			return new Command(win, seq, restart, new EndLoop());
		case 'resetClock':
			return new Command(win, seq, restart, new ResetClock());
		case 'coverBlack':
			return new Command(win, seq, restart, new CoverBlack());
		case 'coverWhite':
			return new Command(win, seq, restart, new CoverWhite());
		case 'unzoom': {
			const turn = readTurn(raw.turn);
			return turn instanceof InvalidNumber ? new InvalidMessage() : new Command(win, seq, restart, new ZoomOut(turn));
		}
		case 'aim': {
			const at = StopIndex.parse(raw.at);
			const turn = readTurn(raw.turn);
			if (at instanceof InvalidNumber || turn instanceof InvalidNumber) return new InvalidMessage();
			return new Command(win, seq, restart, new ZoomAim(at, turn));
		}
		case 'zoom': {
			const at = StopIndex.parse(raw.at);
			const area = ZoomArea.parse(raw.area);
			const turn = readTurn(raw.turn);
			if (at instanceof InvalidNumber || area instanceof InvalidNumber || turn instanceof InvalidNumber) return new InvalidMessage();
			return new Command(win, seq, restart, new ZoomTo(at, area, turn));
		}
		case 'goto': {
			const at = StopIndex.parse(raw.at);
			return at instanceof InvalidNumber ? new InvalidMessage() : new Command(win, seq, restart, new GoTo(at));
		}
	}
};

export type LinkMessage = Ack | Hello | Bye | StageGone | StateMessage | CommandMessage | TraceMessage;

export function parseMessage(data: unknown): LinkMessage | InvalidMessage {
	const result = v.safeParse(MessageShape, data);
	if (!result.success) return new InvalidMessage();
	const message = result.output;
	switch (message.t) {
		case 'trace': {
			const win = message.win === null ? null : WindowId.parse(message.win);
			const restart = RestartId.parse(message.restart);
			const turn = ZoomTurn.parse(message.turn);
			if (win instanceof InvalidId || restart instanceof InvalidId || turn instanceof InvalidNumber) return new InvalidMessage();
			return traceMessage(win, restart, turn, message.data);
		}
		case 'ack':
			return new Ack();
		case 'hello':
		case 'bye': {
			const win = WindowId.parse(message.win);
			if (win instanceof InvalidId) return new InvalidMessage();
			return message.t === 'hello' ? new Hello(win) : new Bye(win);
		}
		case 'gone': {
			const restart = RestartId.parse(message.restart);
			return restart instanceof InvalidId ? new InvalidMessage() : new StageGone(restart);
		}
		case 'state': {
			const state = readState(message.state);
			return state instanceof InvalidMessage ? state : new StateMessage(state);
		}
		case 'cmd': {
			const command = readCommand(message.cmd);
			return command instanceof InvalidMessage ? command : new CommandMessage(command);
		}
	}
}

/** 그림이 나오지 않은 자리를 JSON 으로. 두 창의 메시지와 셸에 내는 상태가 같은 꼴이다 */
export const unseenJson = ({ at, progress, next, audience }: Unseen): v.InferOutput<typeof UnseenShape> => ({
	at: at.value,
	failed: progress instanceof LoadFailed,
	next: next === null ? null : next.value,
	blank: audience instanceof PictureBlank
});

export const zoomJson = ({ x, y, w, h }: ZoomArea): v.InferOutput<typeof ZoomShape> => ({ x, y, w, h });

export const spotJson = ({ id, progress, from }: SeenSpot) => ({
	id, progress, ...(from && { from: from.value })
});

/** 확대의 차례를 JSON 의 칸으로. 모르면 칸이 없다 */
export const turnJson = (turn: ZoomTurn | null): { turn?: number } => (turn === null ? {} : { turn: turn.value });

const commandWire = (c: Command): CommandWire => {
	const base = { win: c.win.value, seq: c.seq.value, restart: c.restart.value };
	const action = c.action;
	if (action instanceof EnterFullscreen) return { ...base, kind: 'enterFullscreen' };
	if (action instanceof ExitFullscreen) return { ...base, kind: 'exitFullscreen' };
	if (action instanceof SelectTool) return { ...base, kind: 'tool', tool: action.tool.value, turn: action.turn.value };
	if (action instanceof Next) return { ...base, kind: 'next' };
	if (action instanceof Prev) return { ...base, kind: 'prev' };
	if (action instanceof GoTo) return { ...base, kind: 'goto', at: action.at.value };
	if (action instanceof PauseLoop) return { ...base, kind: 'pauseLoop' };
	if (action instanceof ResumeLoop) return { ...base, kind: 'resumeLoop' };
	if (action instanceof EndLoop) return { ...base, kind: 'endLoop' };
	if (action instanceof ResetClock) return { ...base, kind: 'resetClock' };
	if (action instanceof CoverBlack) return { ...base, kind: 'coverBlack' };
	if (action instanceof CoverWhite) return { ...base, kind: 'coverWhite' };
	if (action instanceof ZoomAim) return { ...base, kind: 'aim', at: action.at.value, ...turnJson(action.turn) };
	if (action instanceof ZoomTo) return { ...base, kind: 'zoom', at: action.at.value, area: zoomJson(action.area), ...turnJson(action.turn) };
	if (action instanceof ZoomOut) return { ...base, kind: 'unzoom', ...turnJson(action.turn) };
	const unreachable: never = action;
	return unreachable;
};

/** 라이브는 입력 판을, 작업 공간은 화면 서명을 싣는다. 구운 파일은 둘 다 없다. */
export function serializeMessage(m: LinkMessage): unknown {
	if (m instanceof TraceMessage) return { t: 'trace', win: m.win?.value ?? null, restart: m.restart.value, turn: m.turn.value, data: traceJson(m) };
	if (m instanceof Ack) return { t: 'ack' };
	if (m instanceof Hello) return { t: 'hello', win: m.win.value };
	if (m instanceof Bye) return { t: 'bye', win: m.win.value };
	if (m instanceof StageGone) return { t: 'gone', restart: m.restart.value };
	if (m instanceof StateMessage) {
		const s = m.state;
		return {
			t: 'state',
			state: {
				restart: s.restart.value,
				rev: s.rev.value,
				at: s.at.value,
				...(s.sourceAt && { sourceAt: s.sourceAt.value }),
				total: s.total.value,
				time: s.time.value,
				...(s.elapsed instanceof ClockWaiting ? { clockWaiting: true, elapsedMs: 0 } : { elapsedMs: s.elapsed.value }),
				...(s.input === null ? {} : { input: s.input.value }),
				...(s.screen === null ? {} : { screen: s.screen.value }),
				...coverJson(s.cover),
				...fullscreenJson(s.fullscreen),
				...(s.media && { mediaUnread: true }),
				...(s.spot && { spot: spotJson(s.spot) }),
				...(s.unseen === null ? {} : { unseen: unseenJson(s.unseen) }),
				...loopJson(s.looping),
				...(s.tool && { tool: s.tool.value }),
				...(s.zoom && { zoom: zoomJson(s.zoom) }),
				...(s.turn && { zoomTurn: s.turn.value })
			}
		};
	}
	return { t: 'cmd', cmd: commandWire(m.command) };
}

// ---------- 첫 제안 ----------

/** 발표자 보기가 window.opener 에 보내는 첫 메시지: { ph, v, token }. 포트 하나가 함께 간다. */
export function serializeOffer(token: SessionToken): unknown {
	return { ph: 'presenter-link', v: 1, token: token.value };
}

export function parseOffer(data: unknown): Offer | InvalidMessage {
	const result = v.safeParse(OfferShape, data);
	if (!result.success) return new InvalidMessage();
	const token = SessionToken.parse(result.output.token);
	return token instanceof InvalidToken ? new InvalidMessage() : new Offer(token);
}

// ---------- 허브의 채널 ----------

/** 허브에서 두 창이 함께 여는 BroadcastChannel 의 이름. 세션 토큰이 들어가 같은 덱의 두 세션이 섞이지 않는다 */
export function channelName(token: SessionToken): string {
	return `ph-presenter-link-${token.value}`;
}

/** 짝을 잃은 발표자 보기와 발표 화면이 서로를 찾는 채널의 이름. deck 은 그 덱의 발표자 보기 주소(경로)다 */
export function seekChannelName(deck: string): string {
	return `ph-presenter-seek-${deck}`;
}

const SeekShape = v.variant('t', [
	v.object({ t: v.literal('seek'), win: v.string() }),
	v.object({ t: v.literal('found'), win: v.string(), token: v.string() })
]);

export const serializeSeek = (m: Seek | Found): v.InferOutput<typeof SeekShape> =>
	m instanceof Seek ? { t: 'seek', win: m.win.value } : { t: 'found', win: m.win.value, token: m.token.value };

export function parseSeek(data: unknown): Seek | Found | InvalidMessage {
	const result = v.safeParse(SeekShape, data);
	if (!result.success) return new InvalidMessage();
	const win = WindowId.parse(result.output.win);
	if (win instanceof InvalidId) return new InvalidMessage();
	if (result.output.t === 'seek') return new Seek(win);
	const token = SessionToken.parse(result.output.token);
	return token instanceof InvalidToken ? new InvalidMessage() : new Found(win, token);
}

/** 한 토큰을 발표 화면 하나만 쓰도록 묻고 답하는 채널의 이름 */
export function claimChannelName(token: SessionToken): string {
	return `ph-presenter-claim-${token.value}`;
}

const ClaimShape = v.variant('t', [
	v.object({ t: v.literal('claim'), restart: v.string(), at: v.number() }),
	v.object({ t: v.literal('taken'), restart: v.string() })
]);

/** now 는 보내는 때(Date.now)다. 물음에 실어, 멈춰 있다가 늦게 읽은 화면이 알아보게 한다 */
export const serializeClaim = (m: Claim | Taken, now: number): v.InferOutput<typeof ClaimShape> =>
	m instanceof Claim ? { t: 'claim', restart: m.restart.value, at: now } : { t: 'taken', restart: m.restart.value };

/** 물은 지 withinMs 를 넘긴 물음은 LateClaim 이다 */
export function parseClaim(data: unknown, now: number, withinMs: number): Claim | LateClaim | Taken | InvalidMessage {
	const result = v.safeParse(ClaimShape, data);
	if (!result.success) return new InvalidMessage();
	const restart = RestartId.parse(result.output.restart);
	if (restart instanceof InvalidId) return new InvalidMessage();
	if (result.output.t === 'taken') return new Taken(restart);
	return now - result.output.at > withinMs ? new LateClaim(restart) : new Claim(restart);
}

// ---------- 주소 해시 ----------

// '#s=<토큰>&at=<n>' 은 발표 화면, '#presenter&s=<토큰>' 은 발표자 보기다.
export function parseHash(hash: string): StageRole | PresenterRole | NoRole {
	const parts = (hash.startsWith('#') ? hash.slice(1) : hash).split('&');
	const params = new Map<string, string>();
	let presenter = false;
	for (const part of parts) {
		if (part === 'presenter') presenter = true;
		const eq = part.indexOf('=');
		if (eq > 0) params.set(part.slice(0, eq), part.slice(eq + 1));
	}
	const token = SessionToken.parse(params.get('s') ?? '');
	if (token instanceof InvalidToken) return new NoRole();
	if (presenter) return new PresenterRole(token);
	const rawAt = params.get('at') ?? '';
	// 자리가 없거나 안전한 정수가 아니면 첫 자리에서 연다. 토큰은 지켜야 발표자 보기와의 연결이 끊기지 않는다
	const at = /^\d+$/.test(rawAt) ? StopIndex.parse(Number(rawAt)) : new InvalidNumber();
	return new StageRole(token, at instanceof InvalidNumber ? StopIndex.first() : at);
}

export function stageHash(token: SessionToken, at: StopIndex): string {
	return `#s=${token.value}&at=${at.value}`;
}

export function presenterHash(token: SessionToken): string {
	return `#presenter&s=${token.value}`;
}
