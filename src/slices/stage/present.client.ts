import { keepScreenAwake, type ScreenAwake, type ScreenWake } from './awake.client.ts';
import { BootDeck, DeckUnopened, EmbedMode, PresentMode, PresenterMode, type PlayerMode } from './boot.model.ts';
import type { DeckWatch } from './capture.client.ts';
import { DeckFileProblem, DeckMessage, KeyPress, type PlayerFault } from './deck.model.ts';
import { Detail, KeyCode, StopIndex } from './deck.values.ts';
import type { DeckPlayer } from './deck-player.client.ts';
import { elementLinks } from './element-links.client.ts';
import type { StageEffects } from './effects.client.ts';
import { issuesText, showErrorScreen } from './error-screen.client.ts';
import type { Fullscreen } from './fullscreen.client.ts';
import { hideIdleCursor } from './idle-cursor.client.ts';
import { guardLeaving, type LeaveGuard } from './leave-guard.client.ts';
import { PLAYER_KEYS } from './message.wire.ts';
import type { LinkSnapshotJson, LinkSource, OpenPresenter, RelayTrace, RememberPlace } from './ports.ts';
import { listenPresentKeys } from './present-keys.client.ts';
import { listenPresentTouch } from './present-touch.client.ts';
import type { OpenDesk, RequestDesk, Room } from './request-desk.client.ts';
import { InvalidValue, LoadSeq, Mode } from './scene-input.values.ts';
import { createScreenControls, type ScreenControls } from './screen-controls.client.ts';
import { createScreenDrawing } from './screen-drawing.client.ts';
import { createScreenCover, type ScreenCover } from './screen-cover.client.ts';
import { createScreenZoom, type ScreenZoom } from './screen-zoom.client.ts';
import { createSlideNumber } from './slide-number.client.ts';
import { copySlideReference } from './slide-reference.client.ts';
import { createTalkClock, type TalkClock } from './talk-clock.client.ts';
import { createWarmUp, deckFileJobs, type DeckFiles, type WarmUp } from './warm-up.client.ts';
import type { ZoomRegion } from './canvas.values.ts';
import type { ViewSource } from './mount.client.ts';

// 문서의 모드마다 다른 행동. 플레이어(player.client.ts)가 부트 값의 모드로 하나를 만들어 덱 길과 잇는다.
// - embed(허브 화면의 iframe): 부모 창의 메시지로 움직인다. 시작(start)에 할 일이 없고, 해시를 읽지도 적지도 않으며 문서의 키를 듣지
//   않는다. 발표자 보기의 명령도 받지 않는다.
// - present(발표 주소): 부모 창의 메시지를 기다리지 않고 부트 값의 덱을 펴서 시작한다. 주소의 해시가 가리킨 자리에서 열고(없거나 덱
//   밖이면 첫 자리), 시작할 때 한 번, 가는 자리의 그림이 나오기 시작할 때와 정지 자리에 닿을 때마다(준비되지 못한 자리도) remember 를
//   불러 해시에 청중이 보는 자리를 적게 한다.
//   문서의 키와 터치를 듣고, 발표자 보기의 명령(다음·이전·자리로·시계 다시)을 받는다. P 키나 화면의 단추로 발표자 보기를 연다
//   (screen-controls.client.ts). 발표하는 동안 기기의 화면이 꺼지지 않게 한다. 정지 자리에 서 있는 동안 아직 보이지 않은 구간의
//   파일을 미리 받는다(warm-up.client.ts).
//   발표 시계는 처음 넘길 때부터 잰다(talk-clock.client.ts).
//   넘긴 뒤에 탭을 닫거나 다시 불러오려 하면 브라우저가 묻게 한다(leave-guard.client.ts).
//   마우스가 멈춰 있으면 커서를 감춘다(idle-cursor.client.ts).
//   숫자와 Enter 로 그 번호의 슬라이드로 간다(slide-number.client.ts).
//   B·. 과 W 키, 발표자 보기의 명령으로 화면을 가린다(screen-cover.client.ts).
//   Z 키, 화면의 단추, 발표자 보기의 명령으로 슬라이드의 일부를 확대한다(screen-zoom.client.ts). 덱이 움직이면 원래 크기로 돌아온다.
//   서버가 에이전트용 주소를 실었으면 화면의 단추로 청중이 보는 슬라이드의 것을 복사한다(slide-reference.client.ts). 요청을 남기는
//   곳을 실었으면 R 키나 화면의 단추로 그림을 가리켜 요청을 남기고, 다 고치면 U 키로 새 내용을 연다(request-desk.client.ts). H 키로
//   단추를 숨기고 다시 보인다.
// - capture(화면을 찍는 문서): 부트 값의 덱을 첫 자리에서 연다. 해시를 읽지도 적지도 않고 키도 듣지 않는다. 캡처 창구
//   (window.__deck)로만 움직인다. 자동 진행 대기가 있는 자리에 서도 스스로 넘어가지 않아, 찍는 화면이 늘 청한 자리다.
// - presenter(발표자 보기 문서): 무대는 아무것도 하지 않는다. 그 문서는 presenter-view 가 그린다.
// 발표·캡처 문서가 덱을 그리지 못하면(서버가 덱을 열지 못했다, 펴지 못했다, 재생과 어긋나 내렸다) 빈 화면 대신 오류 화면을 그린다.
// 받지 못한 테마 스타일과 글꼴은 다시 시도하지 않는다. 발표자가 문서를 다시 불러오면 해시의 자리로 열린다.

export type DeckDocumentOptions = {
	root: HTMLElement;
	mode: PlayerMode;
	effects: StageEffects;
	/** 문서를 전체화면에 넣고 빼는 길 */
	fullscreen: Fullscreen;
	/** 기기의 화면을 켜 두는 길 */
	wake: ScreenWake;
	/** 클립보드에 글을 담는 길. 담지 못하면 거절한다 */
	copyText(text: string): Promise<void>;
	/** 허브에 요청을 남기는 칸을 만드는 길. 없으면 요청을 남기지 못한다 */
	openDesk: OpenDesk | undefined;
	/** 덱 길. 이 문서가 덱을 열고 키와 명령을 넣는다 */
	decks: Pick<DeckPlayer, 'open' | 'key' | 'next' | 'prev' | 'seek' | 'position' | 'arrival' | 'find' | 'slide' | 'standing' | 'cover' | 'halt' | 'pause' | 'loop' | 'canvas'>;
	/** 요청 탭이 차지한 자리만큼 무대를 비켜 세우는 길 */
	room(taken: Room): void;
	/** 무대를 놓는 창과, 그 영역만 확대해 무대를 다시 놓는 길. null 이면 원래 크기다 */
	zoom: { readonly view: ViewSource; show(region: ZoomRegion | null): void };
	/** 덱의 파일을 받는 길. 발표 문서가 아직 보이지 않은 구간의 파일을 미리 받는다 */
	files: DeckFiles;
	/** 캡처 창구가 듣는 곳. 이 문서가 받은 알림을 그대로 넘긴다 */
	capture: DeckWatch;
};

export type DeckDocument = {
	/** 장면에 줄 mode */
	readonly sceneMode: Mode;
	/** 자동 진행 대기가 있는 자리에서 그 시간 뒤에 스스로 다음으로 가는지 */
	readonly advances: boolean;
	/** 그리지 못한 자리 뒤의 다음과 이전을 청중이 보는 자리에서 다시 세는지 */
	readonly retries: boolean;
	/** 덱 길이 덱과 이동에 생긴 일을 알리는 곳 */
	readonly watch: DeckWatch;
	/** 발표 주소의 해시와 발표자 보기를 잇는 쪽에 내는 면 */
	readonly linkSource: LinkSource;
	/**
	 * 배선이 해시의 자리(없으면 null), 해시에 자리를 적는 함수, 발표자 보기를 여는 함수, 발표 시계가 이미 흐른 시간(ms)을 넘겨
	 * 시작한다. 한 번만 받는다. 시계를 아직 재지 않았으면 그 시간은 null 이고, 처음 넘길 때부터 잰다
	 */
	start(initialAt: number | null, remember: RememberPlace, openPresenter: OpenPresenter, elapsedMs?: number | null, relay?: RelayTrace): void;
	close(): void;
};

/** 전체화면에 넣고 빼는 물리 키(F) */
const FULLSCREEN_KEY = 'KeyF';
/** 발표자 보기를 여는 물리 키(P). 한글 자판에서도 KeyP 다 */
const PRESENTER_KEY = 'KeyP';
/** 청중이 보는 슬라이드에 요청을 적게 하는 물리 키(R) */
const REQUEST_KEY = 'KeyR';
/** 다 고친 요청이 있을 때 새 내용을 여는 물리 키(U) */
const RENEW_KEY = 'KeyU';
/** 화면의 단추를 숨기고 다시 보이는 물리 키(H) */
const CONTROLS_KEY = 'KeyH';
/** 화면을 검게 가리는 물리 키(B 와 마침표). 발표용 리모컨의 화면 끄기 단추는 이 둘 가운데 하나를 보낸다 */
const BLACK_KEYS = ['KeyB', 'Period'];
/** 화면을 희게 가리는 물리 키(W) */
const WHITE_KEY = 'KeyW';
/** 슬라이드의 일부를 확대하고 원래 크기로 되돌리는 물리 키(Z) */
const ZOOM_KEY = 'KeyZ';
/** 확대했을 때만 원래 크기로 되돌린다. 전체화면에서는 브라우저가 먼저 받아 전체화면을 끝낸다 */
const RESTORE_KEY = 'Escape';
/** 처음과 끝으로 가는 키. 화면을 가렸을 때 다음·이전과 달리 걷고 그 자리로 간다 */
const EDGE_KEYS = ['Home', 'End'];

// 빈 면으로 바꾸지 않고 매체 요소를 남긴 사용자 장면도 살핀다.
function unread(item: Element): boolean {
	if (item.hasAttribute('data-media-unread')) return true;
	if (item instanceof HTMLImageElement) return !!(item.currentSrc || item.getAttribute('src')?.trim()) && item.complete && item.naturalWidth === 0;
	if (!(item instanceof HTMLVideoElement)) return false;
	const address = item.getAttribute('src');
	if (address !== null) return address.trim() !== '' && item.error !== null;
	// source를 하나도 읽지 못한 영상에는 오류가 남지 않는다.
	return item.networkState === item.NETWORK_NO_SOURCE && item.querySelector('source') !== null;
}

function hasUnreadMedia(root: HTMLElement): boolean {
	const stage = root.querySelector(':scope > .ph-stage:not([inert])');
	if (!stage) return false;
	for (const item of stage.querySelectorAll('[data-media-unread], img, video')) {
		if (!unread(item) || item.closest('[hidden]') || item.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) === false) continue;
		// 이동하는 장면에서는 같은 무대 안의 빈자리도 아직 화면 밖에 있을 수 있다.
		const a = stage.getBoundingClientRect();
		const b = item.getBoundingClientRect();
		// 크기를 주지 않은 그림은 읽지 못하면 0×0이 된다. 그 자리가 무대 안이면 센다.
		const [right, bottom] = [Math.max(b.right, b.left + 1), Math.max(b.bottom, b.top + 1)];
		if (Math.min(a.right, right) > Math.max(a.left, b.left) && Math.min(a.bottom, bottom) > Math.max(a.top, b.top)) return true;
	}
	return false;
}

/** 연 덱이 없을 때의 자리. 정지 자리가 0 개라 어느 자리도 덱 안이 아니다 */
const NOWHERE: LinkSnapshotJson = { at: 0, total: 0, time: 0, elapsedMs: 0 };

/** 첫 화면에 구간 번호와 컴포넌트 이름을 알린다. 무대 밖에 두고, 닫거나 첫 이동이 시작되면 거둔다. */
function missingNotice(root: HTMLElement, slides: { number: number; scene: string }[]): HTMLElement {
	const doc = root.ownerDocument;
	const notice = doc.createElement('div');
	notice.dataset.componentWarning = '';
	notice.className = 'ph-missing-notice';
	notice.lang = 'ko';
	const text = doc.createElement('div');
	text.setAttribute('role', 'alert');
	const heading = doc.createElement('strong');
	heading.textContent = '컴포넌트가 없어 안내 상자가 나옵니다.';
	text.append(heading);
	for (const { number, scene } of slides) {
		const line = doc.createElement('div');
		line.textContent = `${number}번 · ${scene}`;
		text.append(line);
	}
	const close = doc.createElement('button');
	close.textContent = '닫기';
	close.onclick = () => notice.remove();
	notice.append(text, close);
	root.append(notice);
	return notice;
}

/** 문서 모드에 맞춰 덱을 연결한다. 발표 입력은 시작할 때만 붙이고 오류가 나거나 문서를 닫으면 거둔다. */
export function createDeckDocument(o: DeckDocumentOptions): DeckDocument {
	const mode = o.mode;
	if (mode instanceof PresenterMode) {
		return {
			sceneMode: Mode.capture(),
			advances: false,
			retries: false,
			watch: o.capture,
			linkSource: { state: () => NOWHERE, onCommand: () => {} },
			start: () => {},
			close: () => {}
		};
	}
	if (mode instanceof EmbedMode) {
		return {
			sceneMode: Mode.edit(),
			advances: true,
			retries: false,
			watch: o.capture,
			linkSource: { state: () => NOWHERE, onCommand: () => {} },
			start: () => {},
			close: () => {}
		};
	}

	const presenting = mode instanceof PresentMode;
	const stops = presenting && mode.deck instanceof BootDeck ? mode.deck.references?.sourceStops : null;
	const screen = presenting && mode.deck instanceof BootDeck ? mode.deck.screen : null;
	let started = false;
	let loop: { seconds: number; pause(on: boolean): void; toggle(): void; end(): void } | undefined;
	let notice: HTMLElement | undefined;
	/** 발표 시계. 발표 문서가 시작한 뒤에만 있다 */
	let clock: TalkClock | null = null;
	// 발표 문서만 자리를 내준다. embed·캡처 문서는 늘 빈 자리라, 이 면을 읽는 쪽이 해시에 적을 자리가 없다
	const state: LinkSource['state'] = () => {
		const position = o.decks.position();
		if (clock === null || position === null) return NOWHERE;
		const elapsedMs = clock.elapsed();
		const color = cover?.color() ?? null;
		const region = zoom?.region() ?? null;
		return {
			at: position.seen,
			...(loop && { looping: true, loopSeconds: loop.seconds, ...(pauses.has('loop') && { loopPaused: true }) }),
			...(screen && { screen: screen.text }),
			spot: {
				id: position.seenId, progress: position.seenProgress,
				...(position.transitionFrom !== undefined && { from: position.transitionFrom })
			},
			...(color === null && hasUnreadMedia(o.root) && { mediaUnread: true }),
			...(position.unseen === null ? {} : { unseen: position.unseen }),
			total: position.total,
			...(elapsedMs === null ? { clockWaiting: true } : {}),
			time: position.time,
			elapsedMs: elapsedMs ?? 0,
			...(color === null ? {} : { cover: color }),
			...(region !== null && { zoom: region }),
			...(zoom !== null && { zoomTurn: zoom.turn() }),
			...(o.fullscreen.supported() && o.root.ownerDocument.fullscreenEnabled && { fullscreen: o.fullscreen.active() ? 'on' : 'off' }),
			...(drawing && { tool: drawing.tool() })
		};
	};
	/** 해시에 자리를 적는 함수. 발표 문서가 시작한 뒤에만 있다 */
	let remember: RememberPlace | null = null;
	/** 발표 문서가 덱을 연 동안 잡고 있는 것을 놓는 함수들. 오류 화면을 그리거나 문서를 닫을 때 모두 부른다 */
	const held: (() => void)[] = [];
	const letGo = (): void => {
		for (const release of held.splice(0)) release();
	};
	/** 기기의 화면을 켜 두는 일. 발표 문서가 덱을 연 동안만 있다 */
	let awake: ScreenAwake | null = null;
	/** 화면의 단추. 발표 문서가 덱을 연 동안만 있다 */
	let controls: ScreenControls | null = null;
	/** 요청을 남기는 칸. 요청을 받을 곳이 있는 발표 문서가 덱을 연 동안만 있다 */
	let desk: RequestDesk | null = null;
	/** 요청 탭이 옆에서 차지한 폭(px) */
	let side = 0;
	/** 남은 구간의 파일을 미리 받는 일. 발표 문서가 덱을 연 동안만 있다 */
	let warmUp: WarmUp | null = null;
	/** 발표 도중에 닫히기 전에 묻는 일. 발표 문서가 덱을 연 동안만 있다 */
	let leaving: LeaveGuard | null = null;
	/** 미리 받기에 선 구간이나 가는 구간을 알린다. 이동을 시작했을 때의 자리는 이미 가는 자리다 */
	const warm = (step: 'stand' | 'leave'): void => {
		const position = o.decks.position();
		if (position !== null) warmUp?.[step](position.segment);
	};
	/** 화면 가리기. 발표 문서가 덱을 연 동안만 있다 */
	let cover: ScreenCover | null = null;
	/** 슬라이드의 일부를 확대하는 일. 발표 문서가 덱을 연 동안만 있다 */
	let zoom: ScreenZoom | null = null;
	let drawing: ReturnType<typeof createScreenDrawing> | null = null;
	/** 도착할 때 확대를 풀어도 획을 긋는 동안에는 자동 넘김을 잇지 않는다. */
	const pauses = new Set<'zoom' | 'pen' | 'loop'>();
	const pause = (why: 'zoom' | 'pen' | 'loop', on: boolean): void => {
		if (on) pauses.add(why);
		else pauses.delete(why);
		o.decks.pause(pauses.size > 0);
	};
	/** 그림을 세워 두는 까닭들. 화면을 걷어도 요청을 적는 중이면 세워 둔다 */
	const holds = new Set<'cover' | 'request'>();
	const hold = (why: 'cover' | 'request', on: boolean): void => {
		if (on) holds.add(why);
		else holds.delete(why);
		o.decks.cover(holds.size > 0);
	};
	let links: ReturnType<typeof elementLinks> | undefined;
	const previous = () => {
		if (!links?.previous()) o.decks.prev();
	};
	/** 다음과 이전. 화면을 가렸으면 걷기만 하고 넘기지 않는다 */
	const turn = (go: () => void): void => {
		if (cover?.lift() !== true) go();
	};
	/** 자리를 정해 가는 것. 화면을 가렸으면 걷고 간다 */
	const jump = (at: number): void => {
		cover?.lift();
		o.decks.seek(at);
	};
	// 오류 화면에는 넘길 덱이 없다. 전체화면 단추를 거두고 문서의 키와 터치도 그만 듣는다(방향키와 스페이스가 문제의 목록을 굴린다).
	// 캡처 창구에는 그 까닭을 그대로 넘긴다
	const rejected = (cause: DeckFileProblem | PlayerFault): void => {
		letGo();
		showErrorScreen(o.root, cause);
		o.capture.rejected(cause);
	};

	return {
		sceneMode: presenting ? Mode.present() : Mode.capture(),
		advances: presenting,
		retries: presenting,
		watch: {
			opened: () => o.capture.opened(),
			missingScenes: presenting ? (slides) => {
				notice = missingNotice(o.root, slides);
				held.push(() => notice?.remove());
			} : undefined,
			began: (move, again) => {
				links?.clear();
				notice?.remove();
				notice = undefined;
				const position = o.decks.position();
				if (position !== null) clock?.stood(position.at);
				warm('leave');
				if (position !== null) leaving?.moved(position.at);
				awake?.renew();
				controls?.moved();
				if (!again) {
					drawing?.clear();
					zoom?.end();
					drawing?.interrupt();
				}
				desk?.moved();
				o.capture.began(move, again);
			},
			fitted: () => drawing?.fit(),
			placed: (move) => o.capture.placed(move),
			appeared: () => {
				zoom?.seen();
				remember?.();
				o.capture.appeared();
			},
			// 해시를 먼저 적는다. ready 를 기다리던 쪽이 깨어 주소를 읽을 때 이미 그 자리다
			arrived: (at, stage) => {
				zoom?.seen();
				remember?.();
				warm('stand');
				desk?.moved();
				links?.arrive(at, stage);
				o.capture.arrived(at);
			},
			failed: (at, outcome) => {
				remember?.();
				warm('stand');
				desk?.moved();
				o.capture.failed(at, outcome);
			},
			rejected,
			forgotten: () => o.capture.forgotten()
		},
		linkSource: {
			...(stops && { sourceStops: stops.values, fallbackStops: stops.fallback }), state,
			lines: () => drawing?.lines() ?? [],
			onTrace: (win, turn, data) => drawing?.receive(win, turn, data),
			left: (win) => drawing?.left(win),
			onCommand: (order) => {
				if (!presenting || !started) return;
				awake?.renew();
				if (order.action === 'next') turn(o.decks.next);
				else if (order.action === 'prev') turn(previous);
				else if (order.action === 'pauseLoop') loop?.pause(true);
				else if (order.action === 'resumeLoop') loop?.pause(false);
				else if (order.action === 'endLoop') loop?.end();
				else if (order.action === 'resetClock') clock?.reset();
				else if (order.action === 'enterFullscreen') {
					if (!o.fullscreen.active()) o.fullscreen.enter();
				} else if (order.action === 'exitFullscreen') {
					if (o.fullscreen.active()) o.fullscreen.leave();
				} else if (order.action === 'coverBlack') cover?.toggle('black');
				else if (order.action === 'coverWhite') cover?.toggle('white');
				else if (order.action === 'laser' || order.action === 'pen' || order.action === 'off') {
					if (order.turn !== undefined) drawing?.select(order.action, order.turn, order.win);
				} else if (order.action === 'aim') {
					if (order.at !== undefined) zoom?.aim(order.win, order.at, order.turn);
				} else if (order.action === 'unzoom') zoom?.cancel(order.win, order.turn);
				else if (order.action === 'zoom') {
					if (order.at !== undefined && order.zoom !== undefined) zoom?.order(order.win, order.at, order.zoom, order.turn);
				}
				// 자리가 없는 「자리로」 명령은 버린다
				else if (order.at !== undefined) jump(order.at);
			}
		},
		start: (initialAt, rememberPlace, open, elapsedMs = null, relay) => {
			if (started) return;
			started = true;
			const deck = mode.deck;
			if (deck instanceof DeckUnopened) {
				rejected(new DeckFileProblem(Detail.of(issuesText(deck.issues)), deck.issues));
				return;
			}
			const hashed = presenting ? StopIndex.parse(initialAt) : mode.onlyAt ?? StopIndex.first();
			const at = hashed instanceof InvalidValue ? StopIndex.first() : hashed;
			let place: RequestDesk['place'] = null;
			if (presenting) {
				clock = createTalkClock(() => o.effects.now(), elapsedMs);
				const doc = o.root.ownerDocument;
				/** 재생의 키가 아니라 발표 화면이 스스로 쓰는 물리 키와 그때 할 일 */
				const ownKeys = new Map<string, () => void>();
				remember = rememberPlace;
				held.push(o.fullscreen.onChange(rememberPlace));
				const files = createWarmUp(deckFileJobs(deck, o.files), o.effects);
				warmUp = files;
				held.push(() => {
					files.close();
					warmUp = null;
				});
				const times = new URLSearchParams(doc.location.search).getAll('loop');
				const ms = Number(times[0]) * 1000;
				if (times.length === 1 && ms > 0 && Number.isFinite(ms)) {
					o.decks.loop(ms, false);
					const hold = (paused: boolean): void => {
						if (!loop || paused === pauses.has('loop')) return;
						pause('loop', paused);
						o.decks.loop(ms, paused);
						controls?.loopChanged(paused);
						remember?.();
					};
					const end = (): void => {
						loop = undefined;
						controls?.loopChanged(null);
						o.decks.loop(null, false);
						pause('loop', false);
						ownKeys.delete('KeyK');
						ownKeys.delete('KeyX');
						const url = new URL(doc.location.href);
						url.searchParams.delete('loop');
						try {
							doc.defaultView?.history.replaceState(null, '', url.href);
						} catch {
							// 주소를 바꿀 수 없는 파일에서도 현재 발표의 반복은 끝낸다.
						}
						remember?.();
					};
					loop = { seconds: Number(times[0]), pause: hold, toggle: () => hold(!pauses.has('loop')), end };
					ownKeys.set('KeyK', loop.toggle);
					ownKeys.set('KeyX', end);
				}
				const wake = keepScreenAwake({ doc, effects: o.effects, wake: o.wake, looping: () => !!loop && !pauses.has('loop') });
				awake = wake;
				held.push(() => {
					wake.close();
					awake = null;
				});
				if (doc.defaultView !== null) {
					const guard = guardLeaving(doc.defaultView);
					leaving = guard;
					held.push(() => {
						guard.close();
						leaving = null;
					});
				}
				const sheet = createScreenCover(o.root, {
					hold: (on) => hold('cover', on),
					changed: () => {
						zoom?.covered();
						drawing?.interrupt();
						controls?.zoomed(false);
						remember?.();
						desk?.moved();
					}
				});
				cover = sheet;
				for (const code of BLACK_KEYS) ownKeys.set(code, () => sheet.toggle('black'));
				ownKeys.set(WHITE_KEY, () => sheet.toggle('white'));
				held.push(() => {
					sheet.close();
					cover = null;
				});
				held.push(hideIdleCursor(doc, o.effects));
				const lens = createScreenZoom({
					root: o.root, effects: o.effects, view: o.zoom.view, show: o.zoom.show,
					canvas: o.decks.canvas, at: () => o.decks.position()?.seen ?? null, pause: (on) => pause('zoom', on),
					blocked: () => sheet.color() !== null, took: () => {
						drawing?.clear();
						if (drawing && drawing.tool() !== 'off') {
							drawing.reset();
							remember?.();
						}
						desk?.release();
					},
					changed: (here) => { drawing?.reset(); controls?.zoomed(here); }, tell: () => remember?.()
				});
				zoom = lens;
				const ink = createScreenDrawing(o.root, {
					canvas: o.decks.canvas, effects: o.effects, view: o.zoom.view, zoom: lens, covered: () => sheet.color() !== null,
					moving: () => {
						const position = o.decks.position();
						return !position || position.at !== position.seen;
					},
					took: () => desk?.release(), tell: () => remember?.(), pause: (on) => pause('pen', on),
					relay: (turn, data) => relay?.(turn, data)
				});
				drawing = ink;
				links = elementLinks(o.root, o.decks, () => holds.size > 0 || ink.tool() !== 'off' || lens.active() || pauses.has('zoom'));
				held.push(() => { links?.clear(); links = undefined; });
				held.push(() => { ink.close(); drawing = null; });
				ownKeys.set(ZOOM_KEY, lens.toggle);
				held.push(() => {
					lens.close();
					zoom = null;
				});
				const { references, requests } = deck instanceof BootDeck ? deck : { references: null, requests: null };
				if (requests !== null && o.openDesk !== undefined) {
					const opened = o.openDesk({
						root: o.root, effects: o.effects, requests, onlyShown: !!stops, deck: o.decks, hold: (on) => hold('request', on), took: () => { ink.clear(); ink.reset(); lens.yield(); },
						room: (taken) => { side = taken.right; o.room(taken); },
						covered: () => sheet.color(), copyText: o.copyText,
						reload: () => {
							leaving?.close();
							doc.defaultView?.location.reload();
						}
					});
					desk = opened;
					({ place } = opened);
					ownKeys.set(REQUEST_KEY, opened.write);
					ownKeys.set(RENEW_KEY, opened.renew);
					held.push(() => {
						opened.close();
						desk = null;
					});
				}
				const buttons = createScreenControls({
					root: o.root, effects: o.effects, fullscreen: o.fullscreen, openPresenter: open,
					copyReference: references === null ? null : () => copySlideReference({
						references, position: o.decks.position, origin: doc.location.origin, copyText: o.copyText
					}),
					desk, drawing: ink.buttons, loop,
					zoom: { toggle: lens.toggle, look: () => ({ ...lens.look(), covered: sheet.color() !== null }) }
				});
				controls = buttons;
				if (buttons.toggleFullscreen !== null) ownKeys.set(FULLSCREEN_KEY, buttons.toggleFullscreen);
				ownKeys.set(PRESENTER_KEY, buttons.openPresenter);
				ownKeys.set(CONTROLS_KEY, buttons.toggleHidden);
				held.push(() => {
					buttons.close();
					controls = null;
				});
				const source = deck.source.deck;
				const extended = !!source && typeof source === 'object' && 'firstPage' in source && source.firstPage !== 1;
				const slideNumber = createSlideNumber(() => o.effects.now(), extended);
				held.push(
					listenPresentKeys(doc, {
						enterFullscreen: () => {
							if (o.fullscreen.supported() && !o.fullscreen.active()) o.fullscreen.enter();
						},
						handles: (code) => ink.key(code) !== null || (code === RESTORE_KEY && lens.active()) || PLAYER_KEYS.includes(code) || ownKeys.has(code) || slideNumber.handles(code),
						press: (code) => {
							const typed = slideNumber.handles(code);
							const slide = slideNumber.press(code);
							if (typed) {
								const to = slide === null ? null : o.decks.arrival(slide);
								if (to !== null) jump(to);
								return;
							}
							const draw = ink.key(code);
							if (draw) return draw();
							if (code === RESTORE_KEY) return lens.restore();
							const own = ownKeys.get(code);
							const play = (): void => o.decks.key(new KeyPress(KeyCode.of(code)));
							if (own !== undefined) {
								own();
							} else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(code)) {
								turn(previous);
							} else if (EDGE_KEYS.includes(code)) {
								cover?.lift();
								play();
							} else {
								turn(play);
							}
						}
					})
				);
				held.push(listenPresentTouch(doc, { next: () => turn(o.decks.next), prev: () => turn(previous), middle: buttons.tapped,
					links, dragged: lens.dragged, width: () => doc.documentElement.clientWidth - side }));
			}
			o.decks.open(new DeckMessage(LoadSeq.boot(), deck.source, deck.scenes, deck.themes, at), !presenting && mode.onlyAt ? 'reject' : 'first', place);
			// 해시가 없던 주소에 토큰과 첫 자리를 단다. 연 덱이 없으면(펴지 못했다) 적을 자리가 없어 그대로다
			if (presenting) rememberPlace();
		},
		close: () => {
			letGo();
			remember = null;
		}
	};
}
