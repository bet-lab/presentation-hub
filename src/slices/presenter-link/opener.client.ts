// 발표 화면과 발표자 보기를 잇는 입구. 셸은 원시값과 JSON 꼴로만 이 파일과 말한다.
// 창 열기, 주소 해시 쓰기, 키 판정이 여기 있고, 도메인 클래스는 이 파일 안에서만 만들고 푼다.
import { directScreen, listenFullscreen } from './fullscreen.client.ts';
import { decide } from './gate.decide.ts';
import { Accepted, Gate } from './gate.model.ts';
import { Command, CoverBlack, CoverWhite, EnterFullscreen, ExitFullscreen, GoTo, PauseLoop, ResumeLoop, EndLoop, Next, Prev, ResetClock, SelectTool, ZoomAim, ZoomOut, ZoomTo } from './command.model.ts';
import { coverJson, fullscreenJson, loopJson, readLoop, parseHash, presenterHash, readCover, readFullscreen, readTurn, readUnseen, spotJson, stageHash, traceJson, traceMessage, type Trace, turnJson, unseenJson, zoomJson } from './link.wire.ts';
import { CommandMessage, MediaUnread, PresenterRole, PresenterState, StageGone, StageRole, StateMessage, type TraceMessage } from './message.model.ts';
import { acceptBroadcast, connectBroadcast, type Channel, type StageBroadcast } from './broadcast-transport.client.ts';
import { claimToken } from './claim.client.ts';
import { sessionClock, type ClockStorage } from './clock.client.ts';
import { acceptPresenter, connectToOpener, type OfferEvent, type PostTarget, type TransportWindow } from './port-transport.client.ts';
import { presenterPopup, type PopupOpener } from './popup.client.ts';
import { answerSeekers, seekKey, seekStage } from './seek.client.ts';
import { LINK_TIMING, type PresenterEnd, type PresenterListener, type PresenterTransport, type StageEnd } from './transport.client.ts';
import {
	ClockWaiting,
	CommandSeq,
	DrawingTool,
	DeckInput,
	DeckScreen,
	Elapsed,
	InvalidId,
	InvalidNumber,
	RestartId,
	Revision,
	SceneTime,
	SeenSpot,
	SessionToken,
	StopIndex,
	WindowId,
	ZoomArea
} from './session.values.ts';

// 창에서 쓰는 면만 적는다. 실제 Window 가 그대로 들어가고, 시험은 이 모양의 가짜를 쓴다.
export type LinkWindow = TransportWindow & PopupOpener & {
	/** 발표자 보기의 창 이름. 그 토큰의 발표 화면이 P 로 이 창을 다시 찾는다 */
	name?: string;
	readonly history: { replaceState(data: null, unused: string, url: string): void };
	// 허브의 운반. 없는 브라우저면 포트로 잇는다
	readonly BroadcastChannel?: new (name: string) => Channel;
	// 발표 시계가 0이던 때를 다시 불러온 문서에 넘긴다
	readonly sessionStorage?: ClockStorage;
	// 발표 화면은 주소의 해시가 바뀌는 것을, 발표자 보기는 문서가 떠나는 것을 듣는다
	addEventListener(type: 'hashchange' | 'pagehide', listener: () => void): void;
	removeEventListener(type: 'hashchange' | 'pagehide', listener: () => void): void;
};

/** 확대해 보는 영역. 덱 캔버스의 좌표(px)다 */
export type Zoom = { x: number; y: number; w: number; h: number };
export type Action = 'next' | 'prev' | 'goto' | 'resetClock' | 'pauseLoop' | 'resumeLoop' | 'endLoop' | 'coverBlack' | 'coverWhite' | 'enterFullscreen' | 'exitFullscreen' | 'aim' | 'zoom' | 'unzoom' | DrawingTool['value'];
/** win 은 확대에 딸린 명령(aim, zoom, unzoom)을 보낸 발표자 보기이고, turn 은 그 창이 보고 있던 확대의 차례다 */
export type StageOrder = { action: Action; at?: number; zoom?: Zoom; win?: string; turn?: number };
export type StageSnapshot = {
	at: number;
	total: number;
	// 발표 시계를 아직 재지 않는다. 그때 elapsedMs 는 0 이다
	clockWaiting?: true;
	looping?: true;
	loopSeconds?: number;
	loopPaused?: true;
	time: number;
	elapsedMs: number;
	/** 작업 공간에서 노트를 뺀 화면 서명 */
	screen?: string;
	/** 청중 화면의 정지 자리와 전환 중에만 있는 출발 자리 */
	spot?: { id: string; progress: number; from?: number };
	// 화면을 가렸으면 그 색
	cover?: 'black' | 'white';
	/** 지금 보이는 장면에서 읽지 못한 매체가 있을 때만 보낸다 */
	mediaUnread?: true;
	// 청중 화면에 그림이 나오지 않은 자리. failed 가 거짓이면 불러오는 중이다. next 는 가던 쪽으로 다시 누르면 갈 자리다
	unseen?: { at: number; failed: boolean; next: number | null; blank: boolean };
	/** 확대해 보이고 있으면 그 영역 */
	zoom?: Zoom;
	/** 확대의 차례. 바뀌면 그 전에 시작한 고르기와 옮기기는 끝난 것이다 */
	zoomTurn?: number;
	fullscreen?: 'on' | 'off';
	tool?: DrawingTool['value'];
};
export type PresenterSnapshot = StageSnapshot & { connected: boolean; input?: string; run?: string };

export type StageSource = {
	sourceStops?: readonly number[];
	fallbackStops?: readonly [number, number][];
	state(): StageSnapshot;
	onCommand(c: StageOrder): void;
	onTrace?(win: string, turn: number, data: Trace): void;
	left?(win: string): void;
	lines?(): readonly { x: number; y: number }[][];
};

export type StageHandle = {
	// 지금 토큰. 같은 토큰을 먼저 쓰는 발표 화면이 있으면 연 뒤에 새 토큰으로 바뀐다
	readonly token: string;
	// 주소 해시(#s=<토큰>&at=<n>)에 든 자리. 없으면 null 이다. 셸이 이 자리를 화면에 적용한 뒤 publish() 를 처음 부른다.
	initialAt: number | null;
	// 이 발표의 시계가 0이던 때부터 문서를 열 때까지 흐른 시간(ms). 아직 재지 않은 발표면 null 이다.
	initialElapsedMs: number | null;
	// 발표자 보기를 열고, 다시 불러온 문서가 같은 세션으로 서도록 해시에 토큰과 지금 자리를 적는다.
	openPresenter(): 'opened' | 'blocked';
	// 해시에 토큰과 지금 자리만 적는다. 발표자 보기에는 보내지 않는다. 셸은 자리를 옮길 때마다 부른다(첫 publish 전에도).
	remember(): void;
	// 해시를 적고 발표자 보기에 상태 전체를 보낸다. 첫 publish 전에는 아무 상태도 보내지 않는다.
	publish(): void;
	relay?(turn: number, data: Trace): void;
	isOpenKey(e: KeyboardEvent): boolean;
	close(): void;
};

export type PresenterHandle = {
	// aim 은 발표자가 보고 있는 자리 at 을, zoom 은 그 자리와 영역을 함께 보낸다
	send(action: Action, at?: number, zoom?: Zoom): void;
	trace?(data: Trace): void;
	// 끊긴 발표 화면을 새 토큰과 마지막 자리로 다시 연다. 이어져 있거나 이은 적이 없으면 아무것도 하지 않는다
	reopen(): void;
	close(): void;
};

/** 셸이 어느 쪽으로 뜰지 고른다. 주소 해시를 읽는 코드는 이 슬라이스에만 있다. */
export function readRole(hash: string): 'stage' | 'presenter' {
	return parseHash(hash) instanceof PresenterRole ? 'presenter' : 'stage';
}

const orderOf = ({ action, win: { value: win } }: Command): StageOrder => {
	if (action instanceof EnterFullscreen) return { action: 'enterFullscreen' };
	if (action instanceof ExitFullscreen) return { action: 'exitFullscreen' };
	if (action instanceof SelectTool) return { action: action.tool.value, win, turn: action.turn.value };
	if (action instanceof Next) return { action: 'next' };
	if (action instanceof Prev) return { action: 'prev' };
	if (action instanceof GoTo) return { action: 'goto', at: action.at.value };
	if (action instanceof PauseLoop) return { action: 'pauseLoop' };
	if (action instanceof ResumeLoop) return { action: 'resumeLoop' };
	if (action instanceof EndLoop) return { action: 'endLoop' };
	if (action instanceof ResetClock) return { action: 'resetClock' };
	if (action instanceof CoverBlack) return { action: 'coverBlack' };
	if (action instanceof CoverWhite) return { action: 'coverWhite' };
	if (action instanceof ZoomAim) return { action: 'aim', at: action.at.value, win, ...turnJson(action.turn) };
	if (action instanceof ZoomTo) return { action: 'zoom', at: action.at.value, zoom: zoomJson(action.area), win, ...turnJson(action.turn) };
	if (action instanceof ZoomOut) return { action: 'unzoom', win, ...turnJson(action.turn) };
	const unreachable: never = action;
	return unreachable;
};

const withoutHash = (href: string): string => {
	const i = href.indexOf('#');
	return i < 0 ? href : href.slice(0, i);
};

/** 서버가 확인해 연 두 문서만 첫 판의 조건을 소진한다. 다시 열 때도 저장본과 다른 작업 파일은 열지 않는다. */
function enteredSavedPage(win: LinkWindow, presenter?: string) {
	const url = new URL(win.location.href);
	if (!['http:', 'https:'].includes(url.protocol)) return;
	const order = presenter && new URL(presenter, url).searchParams.get('order');
	if (!url.searchParams.has('saved') && !order) return;
	if (order) url.searchParams.set('order', order);
	if (url.searchParams.has('saved')) {
		url.searchParams.delete('saved');
		url.searchParams.set('source', 'saved');
	}
	try {
		win.history.replaceState(null, '', url.href);
	} catch {
		// 주소를 바꿀 수 없는 창은 다음에도 처음 열었던 판만 허용한다.
	}
}

/** 발표자 보기로 뜬 문서의 발표 화면 쪽. 그 문서는 발표 화면이 아니므로 아무것도 받지도 적지도 않는다 */
const INERT_STAGE: StageHandle = {
	token: '',
	initialAt: null,
	initialElapsedMs: null,
	openPresenter: () => 'blocked',
	remember: () => {},
	publish: () => {},
	isOpenKey: () => false,
	close: () => {}
};

/**
 * 발표 화면 쪽을 시작한다. presenter 는 발표자 보기를 여는 주소(같은 출처의 경로)다. null 이면 이 문서의 주소에 발표자 보기의 해시를
 * 붙여 연다(구운 파일은 한 파일이 두 역할을 한다). 그래서 presenter 가 null 인 문서에서 주소의 해시가 발표자 보기를 가리키면 이 문서는
 * 발표 화면이 아니므로 아무것도 하지 않는 손잡이를 돌려준다. presenter 가 있는 문서(허브의 발표 문서)는 발표자 보기와 주소가 따로라
 * 해시가 발표자 보기를 가리켜도 발표 화면이다. 그 해시는 새 토큰과 지금 자리로 다시 적힌다.
 * input은 라이브 발표 문서가 열린 판이다. 문서가 바뀔 때까지 첫 상태와 모든 박동에 같은 값을 넣는다.
 */
export function startStageLink(win: LinkWindow, o: StageSource, presenter: string | null = null, input: string | null = null): StageHandle {
	const role = parseHash(win.location.hash);
	if (role instanceof PresenterRole && presenter === null) return INERT_STAGE;
	if (presenter !== null) enteredSavedPage(win, presenter);
	let token = role instanceof StageRole ? role.token : SessionToken.random();
	// 옛 발표자 창이 넘긴 shown=1만 발표 순번이다. 새 주소와 상태는 파일의 정지 자리를 쓴다.
	const originalAt = (at: StopIndex) => StopIndex.parse(o.sourceStops?.[at.value] ?? at.value);
	const address = (at: number) => {
		if (!o.sourceStops || win.location.hash.split('&').includes('shown=1')) return at;
		const exact = o.sourceStops.indexOf(at);
		if (exact >= 0) return exact;
		if (new URL(win.location.href).searchParams.get('run')) return o.fallbackStops?.find(([old]) => old === at)?.[1] ?? 0;
		const next = o.sourceStops.findIndex((stop) => stop >= at);
		return next < 0 ? Math.max(0, o.sourceStops.length - 1) : next;
	};
	const initialAt = role instanceof StageRole ? address(role.at.value) : null;
	const opened = input === null ? null : DeckInput.parse(input);
	if (opened instanceof InvalidId) throw new Error('발표 문서의 덱 입력 판이 잘못되었다');
	const restart = RestartId.random(); // 문서를 불러올 때마다 새로 발급한다
	let clock = sessionClock(win, token);
	const initialElapsedMs = clock.elapsedMs;
	let gate = Gate.empty();
	let rev = 0;
	let published = false;
	// 발표자 보기가 붙은 끝. 포트 연결마다 하나, 허브의 채널에 하나다
	const ends = new Set<StageEnd>();
	let shownHash = win.location.hash;

	/** 지금 상태를 문서의 판과 함께 보낸다. 값 범위를 벗어나면 보내지 않는다. */
	const capture = (): StateMessage | null => {
		const s = o.state();
		rev += 1;
		const at = StopIndex.parse(s.at);
		const total = StopIndex.parse(s.total);
		const time = SceneTime.parse(s.time);
		const elapsed = s.clockWaiting === true ? new ClockWaiting() : Elapsed.parse(s.elapsedMs);
		const revision = Revision.parse(rev);
		if (at instanceof InvalidNumber || total instanceof InvalidNumber || revision instanceof InvalidNumber) return null;
		if (time instanceof InvalidNumber || elapsed instanceof InvalidNumber) return null;
		const spot = s.spot === undefined ? null : SeenSpot.parse(s.spot, at);
		if (spot instanceof InvalidNumber) return null;
		const unseen = s.unseen === undefined ? null : readUnseen(s.unseen);
		if (unseen instanceof InvalidNumber) return null;
		const screen = s.screen === undefined ? null : DeckScreen.parse(s.screen);
		if (screen instanceof InvalidId) return null;
		const zoom = s.zoom === undefined ? null : ZoomArea.parse(s.zoom);
		const turn = readTurn(s.zoomTurn);
		const loop = readLoop(s);
		if (loop instanceof InvalidNumber) return null;
		const sourceAt = originalAt(at);
		if (zoom instanceof InvalidNumber || turn instanceof InvalidNumber || sourceAt instanceof InvalidNumber) return null;
		return new StateMessage(new PresenterState(
			restart, revision, at, total, time, elapsed, opened, readCover(s.cover), unseen, spot, screen, s.mediaUnread ? new MediaUnread() : null, zoom, turn, sourceAt, s.tool ? DrawingTool.of(s.tool) : null,
			loop, readFullscreen(s.fullscreen)
		));
	};

	// 새로고침해도 같은 세션과 자리를 잇도록 해시에 토큰과 지금 자리를 적는다. 보내기와 따로 둔다: 다시 불러온 문서가
	// 복원할 것은 첫 상태를 보내기 전에도 있어야 한다. 막히면(Safari 의 횟수 제한 등) 그냥 둔다.
	// 주소는 문서 주소를 앞에 붙인 절대 주소로 넘긴다. 조각만 넘기면 <base> 기준으로 풀려 경로가 바뀐다.
	const writeHash = (at: StopIndex): void => {
		const original = originalAt(at);
		if (original instanceof InvalidNumber) return;
		const next = stageHash(token, original);
		if (next === shownHash) return;
		try {
			win.history.replaceState(null, '', withoutHash(win.location.href) + next);
			shownHash = next;
		} catch {
			// 주소를 못 고쳐도 발표는 이어진다
		}
	};

	// 다시 불러온 문서가 복원할 수 있는 자리만 적는다. 덱 밖의 자리(at ≥ total)면 앞에 적은 해시를 그대로 둔다
	const remember = (): void => {
		const s = o.state();
		const at = StopIndex.parse(s.at);
		const total = StopIndex.parse(s.total);
		if (at instanceof InvalidNumber || total instanceof InvalidNumber || !at.isWithin(total)) return;
		writeHash(at);
	};

	const publish = (): void => {
		const first = !published;
		published = true;
		const m = capture();
		if (m === null) return;
		// 허브의 편집기와 캡처 문서도 startStageLink 를 지난다. 발표하는 문서만 자리를 알리므로 그때 적는다
		clock.follow(m.state.elapsed instanceof ClockWaiting ? null : m.state.elapsed.value);
		if (m.state.at.isWithin(m.state.total)) writeHash(m.state.at);
		for (const end of ends) end.send(m);
		if (first) channel?.announce(m);
	};

	// 두 운반이 같은 관문을 지난다. 어느 운반으로 온 명령이든 한 번만 처리하고, 처리할 때마다 붙은 끝 모두에 전체 상태를 보낸다
	const relay = (seen: number, data: Trace): void => {
		const turn = readTurn(seen);
		if (!published || !turn || turn instanceof InvalidNumber) return;
		const message = traceMessage(null, restart, turn, data);
		for (const end of ends) end.send(message);
	};
	const receive = (cm: CommandMessage) => {
		const decision = decide(gate, cm.command, restart);
		if (!(decision instanceof Accepted)) return;
		gate = decision.gate;
		o.onCommand(orderOf(cm.command));
		publish(); // 처리할 때마다 전체 상태를 회신한다
	};
	const listener = {
		trace: (m: TraceMessage) => {
			if (m.win && restart.equals(m.restart)) o.onTrace?.(m.win.value, m.turn.value, traceJson(m));
		},
		left: (name: string) => o.left?.(name),
		link: (l: StageEnd) => {
			ends.add(l);
			// 늦게 연 발표자 보기도 그때까지의 경과 시간이 든 첫 상태를 받는다. 첫 publish 전에는 보내지 않는다.
			const m = published ? capture() : null;
			if (m === null) return;
			l.send(m);
			// 새 창이 붙을 때만 이 장의 선을 복원한다. 채널을 함께 듣는 창도 같은 그림을 한 번만 갖는다.
			const lines = o.lines?.();
			if (m.state.turn && lines?.length) {
				l.send(traceMessage(null, restart, m.state.turn, { kind: 'clear' }));
				for (const points of lines) l.send(traceMessage(null, restart, m.state.turn, { kind: 'start', points }));
			}
		},
		unlink: (l: StageEnd) => {
			ends.delete(l);
		},
		message: (cm: CommandMessage) => {
			// 전체화면 명령은 직접 연 창과 출처를 확인한 뒤에만 받는다.
			if (cm.command.action instanceof EnterFullscreen || cm.command.action instanceof ExitFullscreen) return;
			receive(cm);
		},
		beat: () => (published ? capture() : null)
	};
	const Broadcast = win.BroadcastChannel;
	const open = Broadcast === undefined ? null : (name: string): Channel => new Broadcast(name);
	let stopPorts: (() => void) | null = null;
	let channel: StageBroadcast | null = null;
	/** 지금 토큰으로 발표자 보기를 받기 시작한다 */
	const join = (): void => {
		stopPorts = acceptPresenter(win, token, listener);
		channel = open === null ? null : acceptBroadcast(open, token, listener);
	};
	const part = (): void => {
		stopPorts?.();
		channel?.stop();
		stopPorts = null;
		channel = null;
		ends.clear();
	};

	// 허브의 발표 문서만 토큰을 묻고 찾는 창에 답한다. 편집기와 캡처 문서는 발표자 보기의 주소가 없고, 구운 파일의 발표자 보기는 저를 연
	// 창의 포트로만 이어 주소를 복사한 창과 섞이지 않는다
	const hub = open !== null && presenter !== null ? { open, deck: seekKey(new URL(presenter, win.location.href)) } : null;
	let stopClaiming: (() => void) | null = null;
	/** 먼저 쓰는 화면이 있어 새 토큰으로 물러났다 */
	let yielded = false;
	const claim = (ask: boolean): void => {
		if (hub === null) return;
		stopClaiming = claimToken(hub.open, token, restart, ask, {
			// 묻는 동안 보내지 못한 첫 상태를 이제 알린다
			settled: () => {
				join();
				const m = published ? capture() : null;
				if (m !== null) channel?.announce(m);
			},
			taken: () => {
				stopClaiming?.();
				part();
				yielded = true;
				token = SessionToken.random();
				clock = sessionClock(win, token);
				join();
				claim(false);
				if (published) publish();
				else remember();
			}
		});
	};
	// 주소에서 읽은 토큰은 먼저 쓰는 화면이 있을 수 있다. 물어보는 동안에는 아무것도 받거나 보내지 않는다
	const asked = hub !== null && role instanceof StageRole;
	if (!asked) join();
	claim(asked);
	const stopAnswering = hub === null ? null : answerSeekers(hub.open, hub.deck, {
		token: () => (published && channel !== null && ends.size === 0 ? token : null),
		yielded: () => yielded,
		now: () => Date.now()
	});

	const stopFullscreen = listenFullscreen(win, () => token, receive);
	const stopCalling = callPresenter(win, () => ends.size === 0);
	const popup = presenterPopup(win);
	// 문서가 떠나면(닫기, 다시 불러오기) 붙은 발표자 보기에게 알린다. 다시 불러오는 동안 발표자 보기가 앞 문서를 보고 명령을 보내지 않는다
	const onLeave = (): void => {
		popup.cancel();
		const gone = new StageGone(restart);
		for (const end of ends) end.send(gone);
		channel?.leave(gone);
	};
	win.addEventListener('pagehide', onLeave);

	// 열린 발표 탭에서 주소의 자리를 고치면(문서는 다시 불러오지 않는다) 그 자리로 간다. 해시에는 이 세션의 토큰과 간 자리를 다시
	// 적는다. 토큰이 다른 해시(다른 세션의 주소)로는 가지 않고 지금 자리를 다시 적는다. 이 문서가 replaceState 로 적은 해시는 이
	// 사건을 내지 않는다
	const onHash = (): void => {
		shownHash = win.location.hash;
		const role = parseHash(win.location.hash);
		if (role instanceof StageRole && role.token.equals(token)) {
			o.onCommand({ action: 'goto', at: address(role.at.value) });
			if (published) publish();
			else remember();
			return;
		}
		remember();
	};
	win.addEventListener('hashchange', onHash);

	return {
		get token() { return token.value; },
		initialAt,
		initialElapsedMs,
		openPresenter() {
			// 발표자 보기는 이 토큰으로 이어진다. 첫 상태를 보내기 전에 다시 불러와도 같은 토큰으로 서게 먼저 적는다
			remember();
			// 토큰마다 이름이 하나라 이미 열린 발표자 보기가 있으면 새 창을 더 만들지 않고 그 창을 쓴다
			// 같은 파일로 여는 발표자 창도 반복 여부는 발표 화면의 최신 상태로만 안다.
			const page = new URL(withoutHash(win.location.href));
			if (page.searchParams.has('loop')) page.searchParams.delete('loop');
			return popup.open((presenter ?? page.href) + presenterHash(token), presenterName(token));
		},
		remember,
		publish, relay,
		// 한글 자판에서도 KeyP 는 KeyP 다. 조합 중의 키와 단축키 조합은 입력이 아니다.
		isOpenKey: (e) => e.code === 'KeyP' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.isComposing,
		close() {
			popup.cancel();
			win.removeEventListener('hashchange', onHash);
			win.removeEventListener('pagehide', onLeave);
			stopClaiming?.();
			stopAnswering?.();
			stopCalling?.();
			stopFullscreen();
			part();
		}
	};
}

/** 토큰마다 하나인 발표자 보기의 창 이름 */
const presenterName = (token: SessionToken): string => `ph-presenter-${token.value}`;

/** 다시 연 창이 이만큼 지나도 이어지지 않으면 다시 누를 때 새로 연다(ms) */
const REOPEN_MS = 10_000;

type OpenedWindow = { readonly closed: boolean; focus(): void };
const isOpenedWindow = (opened: unknown): opened is OpenedWindow => typeof opened === 'object' && opened !== null && 'closed' in opened && 'focus' in opened;
const isPostTarget = (opened: unknown): opened is PostTarget => typeof opened === 'object' && opened !== null && 'postMessage' in opened;

// 다시 연 파일은 청중 창 쪽이 opener를 안다. 주소를 복사한 창이 끼어들지 않게 주소와 무관한 창 이름을 맞춘 뒤에만 포트를 보낸다.
const stageNameKey = (token: SessionToken): string => `ph-reopened-${token.value}`;

function savedStageName(win: LinkWindow, token: SessionToken): string | null {
	try {
		return win.location.href.startsWith('file:') ? win.sessionStorage?.getItem(stageNameKey(token)) ?? null : null;
	} catch {
		return null;
	}
}

function callPresenter(win: LinkWindow, alone: () => boolean): (() => void) | null {
	const { name, opener } = win;
	if (!win.location.href.startsWith('file:') || !opener || !name || !/^ph-stage-[a-f0-9]{32}$/.test(name)) return null;
	const timer = setInterval(() => {
		if (alone()) opener.postMessage(name, '*', []);
	}, LINK_TIMING.retryMs);
	return () => clearInterval(timer);
}

/** 이 발표자 보기의 덱을 발표하는 주소. 허브는 두 주소가 따로이고, 구운 파일은 한 파일이 두 역할을 한다 */
const stageAddress = (href: string): string => withoutHash(href).replace(/\/presenter(?=\?|$)/, '/present');

/**
 * 마지막으로 받은 문서의 판과 재생 상태를 함께 알리며 끊긴 동안에는 명령을 버린다. 발표 화면이 돌아오지 않으면 같은 덱의 다른 발표 화면을
 * 찾아 그 토큰으로 옮겨 잇는다(seek.client.ts)
 */
export function startPresenterLink(win: LinkWindow, o: { onState(s: PresenterSnapshot): void; onTrace?(data: Trace): void }): PresenterHandle {
	enteredSavedPage(win);
	const role = parseHash(win.location.hash);
	if (!(role instanceof PresenterRole)) return { send: () => {}, reopen: () => {}, close: () => {} };

	const legacyMarker = win.location.hash.split('&').includes('shown=1') ? '&shown=1' : '';
	let { token } = role;
	const me = WindowId.random();
	let seq = 0;
	let last: PresenterState | null = null;
	let end: PresenterEnd | null = null;
	/** 짝이 없어진 때. 이어져 있으면 null 이다. 처음 이을 때까지도 짝이 없다 */
	let lostAt: number | null = Date.now();
	/** 마지막 상태를 받은 때 */
	let takenAt = 0;
	/** 이 창이 다시 연 발표 화면. 구운 파일은 창을 거쳐서만 이으므로 그 창에 연결을 청한다 */
	let reopened: PostTarget | null = null;
	// 원래 창이 살아 있어도 다시 연 발표의 토큰은 그쪽으로 보내지 않는다.
	const screen = directScreen(win, () => reopened ?? win.opener, () => token);
	const expected = savedStageName(win, token);
	const onCall = (event: OfferEvent): void => {
		if (!reopened && token.equals(role.token) && event.data === expected && isPostTarget(event.source)) reopened = event.source;
	};
	if (expected !== null) win.addEventListener('message', onCall);
	/** 다시 연 창이 아직 이어지지 않았다. 그동안 단추를 또 누르면 창을 더 열지 않고 그 창을 앞으로 가져온다 */
	let opening: { readonly window: OpenedWindow; readonly since: number } | null = null;

	/** 판을 보내지 않는 이전 발표 화면에 연결되면 앞 문서의 판도 버린다. */
	const show = (connected: boolean): void => {
		if (last === null) return;
		o.onState({
			at: last.at.value,
			total: last.total.value,
			time: last.time.value,
			...(last.elapsed instanceof ClockWaiting ? { clockWaiting: true, elapsedMs: 0 } : { elapsedMs: last.elapsed.value }),
			...(last.input === null ? {} : { input: last.input.value }),
			...(last.screen === null ? {} : { screen: last.screen.value }),
			...coverJson(last.cover),
			...loopJson(last.looping),
			...(connected && last.fullscreen && screen.target() && fullscreenJson(last.fullscreen)),
			...(last.media && { mediaUnread: true }),
			// 주소와 채널의 세션 토큰을 넘기지 않는다. 한 발표 화면에 연결된 모든 창이 같은 회차다.
			...(last.spot && { spot: spotJson(last.spot), run: last.restart.value }),
			...(last.unseen === null ? {} : { unseen: unseenJson(last.unseen) }),
			...(last.tool && { tool: last.tool.value }),
			...(last.zoom && { zoom: zoomJson(last.zoom) }),
			...(last.turn && { zoomTurn: last.turn.value }),
			connected
		});
	};

	// 같은 restart 에서 판이 앞서지 않는 상태는 옛것이다. restart 가 바뀌면 앞 상태를 버리고 새로 시작한다.
	const take = (state: PresenterState): void => {
		const same = last !== null && last.restart.equals(state.restart);
		if (same && last !== null && !state.rev.isAfter(last.rev)) return;
		last = state;
		takenAt = Date.now();
		show(true);
	};

	const listener: PresenterListener = {
		open: (l, first) => {
			end = l;
			lostAt = null;
			opening = null;
			take(first);
		},
		message: (m) => take(m.state),
		trace: (m) => {
			if (last?.restart.equals(m.restart) && last.turn?.value === m.turn.value) o.onTrace?.(traceJson(m));
		},
		lost: () => {
			end = null;
			lostAt = Date.now();
			show(false);
		}
	};
	// 구운 파일(file://)은 BroadcastChannel 이 브라우저마다 닿지 않을 수 있어 window.opener 와 포트로 잇는다. 허브는 채널로 잇는다:
	// 발표 화면이 연 창이 아니어도(주소를 옮겨 연 창) 이어진다
	const Broadcast = win.BroadcastChannel;
	const Hub = win.location.href.startsWith('file:') ? undefined : Broadcast;
	const connect = (): PresenterTransport =>
		Hub === undefined
			? connectToOpener({ get opener() { return reopened ?? (expected === null ? win.opener : null); } }, token, me, listener)
			: connectBroadcast((name) => new Hub(name), token, me, listener);
	let transport = connect();
	/** 다른 발표 화면의 토큰으로 옮긴다. 이 창을 다시 불러와도 그 발표 화면과 이어지게 해시도 고친다 */
	const move = (other: SessionToken): void => {
		if (other.equals(token)) return;
		transport.leave();
		transport.stop();
		end = null;
		lostAt = Date.now();
		show(false);
		token = other;
		transport = connect();
		win.name = presenterName(token);
		try {
			win.history.replaceState(null, '', withoutHash(win.location.href) + presenterHash(token) + (last?.sourceAt ? '' : legacyMarker));
		} catch {
			// 주소를 못 고쳐도 이어진다
		}
	};
	const stopSeeking = Hub === undefined ? null : seekStage((name) => new Hub(name), () => seekKey(new URL(win.location.href)), me, {
		lostAt: () => lostAt,
		now: () => Date.now(),
		found: move
	});
	// 발표 화면에서 P 를 누르면 이 창의 해시만 그 발표 화면의 토큰으로 바뀐다. 다른 발표 화면에 붙어 있었으면 돌아간다
	const onHash = (): void => {
		const now = parseHash(win.location.hash);
		if (now instanceof PresenterRole) move(now.token);
	};
	win.addEventListener('hashchange', onHash);
	// 창을 닫거나 다시 불러오면 발표 화면이 이 창을 바로 잊도록 떠난다고 알린다
	const onLeave = (): void => transport.leave();
	win.addEventListener('pagehide', onLeave);

	return {
		trace(data) {
			if (end && last?.turn) end.send(traceMessage(me, last.restart, last.turn, data));
		},
		send(action, at, zoom) {
			// 끊겨 있으면 버린다. 나중에 한꺼번에 적용되지 않게 한다.
			if (end === null || last === null) return;
			const order = actionOf(action, at, zoom, last.turn);
			const next = CommandSeq.parse(seq + 1);
			if (order === null || next instanceof InvalidNumber) return;
			seq += 1;
			const message = new CommandMessage(new Command(me, next, last.restart, order));
			if (order instanceof EnterFullscreen || order instanceof ExitFullscreen) {
				if (last.fullscreen && !screen.send(message)) show(true);
			} else end.send(message);
		},
		reopen() {
			if (end !== null || last === null) return;
			if (opening !== null && !opening.window.closed && Date.now() - opening.since < REOPEN_MS) {
				opening.window.focus();
				return;
			}
			// 새 토큰으로 연다. 가려져 느려졌을 뿐인 앞의 발표 화면이 남아 있으면 같은 토큰은 그 화면이 지킨다.
			// 새 창은 연 창의 sessionStorage 를 복사해 받는다. 시계가 0이던 때를 여기 적어 두면 다시 연 발표 화면이 지난 시간을 잇는다
			const { at, sourceAt, elapsed } = last;
			const fresh = SessionToken.random();
			const hash = sourceAt ? stageHash(fresh, sourceAt) : stageHash(fresh, at) + legacyMarker;
			sessionClock(win, fresh).follow(elapsed instanceof ClockWaiting ? null : elapsed.value + (Date.now() - takenAt));
			const name = win.location.href.startsWith('file:') ? `ph-stage-${WindowId.random().value}` : '_blank';
			const page = new URL(stageAddress(win.location.href));
			if (last.looping?.interval) page.searchParams.set('loop', String(last.looping.interval.seconds));
			else if (page.searchParams.has('loop')) page.searchParams.delete('loop');
			// 같은 창의 탭으로 열면 발표자 보기로 돌아온 순간 청중 문서가 숨겨져 전체화면을 받을 수 없다.
			const stage = win.open(page.href + hash, name, name === '_blank' ? 'popup' : '');
			if (stage === null || stage === undefined) return;
			// 시계와 달리 복구용 이름은 청중 창과 그 창이 P로 열 발표자 창에 물려주지 않는다.
			if (name !== '_blank') {
				try {
					win.sessionStorage?.setItem(stageNameKey(fresh), name);
				} catch {
					// 저장소가 막혀도 지금 연 두 창은 바로 잇는다.
				}
			}
			if (isPostTarget(stage)) reopened = stage;
			move(fresh);
			opening = isOpenedWindow(stage) ? { window: stage, since: Date.now() } : null;
		},
		close() {
			win.removeEventListener('pagehide', onLeave);
			win.removeEventListener('hashchange', onHash);
			win.removeEventListener('message', onCall);
			stopSeeking?.();
			transport.stop();
			end = null;
		}
	};
}

/** turn 은 마지막으로 받은 확대의 차례다 */
const actionOf = (action: Action, at: number | undefined, zoom: Zoom | undefined, turn: PresenterState['turn']): Command['action'] | null => {
	switch (action) {
		case 'enterFullscreen':
			return new EnterFullscreen();
		case 'exitFullscreen':
			return new ExitFullscreen();
		case 'laser':
		case 'pen':
		case 'off':
			return turn && new SelectTool(DrawingTool.of(action), turn);
		case 'next':
			return new Next();
		case 'prev':
			return new Prev();
		case 'pauseLoop':
			return new PauseLoop();
		case 'resumeLoop':
			return new ResumeLoop();
		case 'endLoop':
			return new EndLoop();
		case 'resetClock':
			return new ResetClock();
		case 'coverBlack':
			return new CoverBlack();
		case 'coverWhite':
			return new CoverWhite();
		case 'unzoom':
			return new ZoomOut(turn);
		case 'aim': {
			const index = at === undefined ? new InvalidNumber() : StopIndex.parse(at);
			return index instanceof InvalidNumber ? null : new ZoomAim(index, turn);
		}
		case 'zoom': {
			const index = at === undefined ? new InvalidNumber() : StopIndex.parse(at);
			const area = zoom === undefined ? new InvalidNumber() : ZoomArea.parse(zoom);
			return index instanceof InvalidNumber || area instanceof InvalidNumber ? null : new ZoomTo(index, area, turn);
		}
		case 'goto': {
			const index = at === undefined ? new InvalidNumber() : StopIndex.parse(at);
			return index instanceof InvalidNumber ? null : new GoTo(index);
		}
	}
};
