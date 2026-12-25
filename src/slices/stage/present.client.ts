import { keepScreenAwake, type ScreenAwake, type ScreenWake } from './awake.client.ts';
import { DeckUnopened, EmbedMode, PresentMode, PresenterMode, type PlayerMode } from './boot.model.ts';
import type { DeckWatch } from './capture.client.ts';
import { DeckFileProblem, DeckMessage, KeyPress, type PlayerFault } from './deck.model.ts';
import { Detail, KeyCode, StopIndex } from './deck.values.ts';
import type { DeckPlayer } from './deck-player.client.ts';
import type { StageEffects } from './effects.client.ts';
import { issuesText, showErrorScreen } from './error-screen.client.ts';
import { createFullscreenControl, type Fullscreen, type FullscreenControl } from './fullscreen.client.ts';
import { PLAYER_KEYS } from './message.wire.ts';
import type { LinkSnapshotJson, LinkSource, OpenPresenter, RememberPlace } from './ports.ts';
import { showPresenterButton, type PresenterButton } from './presenter-button.client.ts';
import { listenPresentKeys } from './present-keys.client.ts';
import { listenPresentTouch } from './present-touch.client.ts';
import { InvalidValue, LoadSeq, Mode } from './scene-input.values.ts';
import { createWarmUp, deckFileJobs, type DeckFiles, type WarmUp } from './warm-up.client.ts';

// 문서의 모드마다 다른 행동. 플레이어(player.client.ts)가 부트 값의 모드로 하나를 만들어 덱 길과 잇는다.
// - embed(허브 화면의 iframe): 부모 창의 메시지로 움직인다. 시작(start)에 할 일이 없고, 해시를 읽지도 적지도 않으며 문서의 키를 듣지
//   않는다. 발표자 보기의 명령도 받지 않는다.
// - present(발표 주소): 부모 창의 메시지를 기다리지 않고 부트 값의 덱을 펴서 시작한다. 주소의 해시가 가리킨 자리에서 열고(없거나 덱
//   밖이면 첫 자리), 시작할 때 한 번과 정지 자리에 닿을 때마다(준비되지 못한 자리도) remember 를 불러 해시에 자리를 적게 한다.
//   문서의 키와 터치를 듣고, 발표자 보기의 명령(다음·이전·자리로·시계 다시)을 받는다. P 키로 발표자 보기를 연다. 브라우저가 창을 막으면
//   「발표자 보기 열기」 단추를 보이고, 그 단추를 누르면 다시 연다. 발표하는 동안 기기의 화면이 꺼지지 않게 한다. 정지 자리에 서
//   있는 동안 아직 보이지 않은 구간의 파일을 미리 받는다(warm-up.client.ts).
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
	/** 덱 길. 이 문서가 덱을 열고 키와 명령을 넣는다 */
	decks: Pick<DeckPlayer, 'open' | 'key' | 'next' | 'prev' | 'seek' | 'position'>;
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
	/** 덱 길이 덱과 이동에 생긴 일을 알리는 곳 */
	readonly watch: DeckWatch;
	/** 발표 주소의 해시와 발표자 보기를 잇는 쪽에 내는 면 */
	readonly linkSource: LinkSource;
	/**
	 * 배선이 해시의 자리(없으면 null), 해시에 자리를 적는 함수, 발표자 보기를 여는 함수, 발표 시계가 이미 흐른 시간(ms)을 넘겨
	 * 시작한다. 한 번만 받는다
	 */
	start(initialAt: number | null, remember: RememberPlace, openPresenter: OpenPresenter, elapsedMs?: number): void;
	close(): void;
};

/** 전체화면에 넣고 빼는 물리 키(F) */
const FULLSCREEN_KEY = 'KeyF';
/** 발표자 보기를 여는 물리 키(P). 한글 자판에서도 KeyP 다 */
const PRESENTER_KEY = 'KeyP';

/** 연 덱이 없을 때의 자리. 정지 자리가 0 개라 어느 자리도 덱 안이 아니다 */
const NOWHERE: LinkSnapshotJson = { at: 0, total: 0, time: 0, elapsedMs: 0 };

/** 문서 모드에 맞춰 덱을 연결한다. 발표 입력은 시작할 때만 붙이고 오류가 나거나 문서를 닫으면 거둔다. */
export function createDeckDocument(o: DeckDocumentOptions): DeckDocument {
	const mode = o.mode;
	if (mode instanceof PresenterMode) {
		return {
			sceneMode: Mode.capture(),
			advances: false,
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
			watch: o.capture,
			linkSource: { state: () => NOWHERE, onCommand: () => {} },
			start: () => {},
			close: () => {}
		};
	}

	const presenting = mode instanceof PresentMode;
	let started = false;
	/** 발표 시계가 0 이던 때. 발표 문서가 시작한 뒤에만 있다 */
	let clockFrom: number | null = null;
	// 발표 문서만 자리를 내준다. embed·캡처 문서는 늘 빈 자리라, 이 면을 읽는 쪽이 해시에 적을 자리가 없다
	const state: LinkSource['state'] = () => {
		const position = o.decks.position();
		if (clockFrom === null || position === null) return NOWHERE;
		return { at: position.at, total: position.total, time: position.time, elapsedMs: Math.max(0, Math.round(o.effects.now() - clockFrom)) };
	};
	/** 해시에 자리를 적는 함수. 발표 문서가 시작한 뒤에만 있다 */
	let remember: RememberPlace | null = null;
	let stopInput: (() => void) | null = null;
	/** 전체화면 단추. 발표 문서가 덱을 열고, 브라우저가 문서를 전체화면에 넣을 수 있을 때만 있다 */
	let screen: FullscreenControl | null = null;
	/** 기기의 화면을 켜 두는 일. 발표 문서가 덱을 연 동안만 있다 */
	let awake: ScreenAwake | null = null;
	/** 브라우저가 발표자 보기의 창을 막았을 때 보이는 단추 */
	let presenterButton: PresenterButton | null = null;
	/** 남은 구간의 파일을 미리 받는 일. 발표 문서가 덱을 연 동안만 있다 */
	let warmUp: WarmUp | null = null;
	/** 미리 받기에 선 구간이나 가는 구간을 알린다. 이동을 시작했을 때의 자리는 이미 가는 자리다 */
	const warm = (step: 'stand' | 'leave'): void => {
		const position = o.decks.position();
		if (position !== null) warmUp?.[step](position.segment);
	};
	/** 발표자 보기를 연다. 막히면 단추를 보이고, 열리면 단추를 거둔다 */
	let openPresenter: (() => void) | null = null;
	// 오류 화면에는 넘길 덱이 없다. 전체화면 단추를 거두고 문서의 키와 터치도 그만 듣는다(방향키와 스페이스가 문제의 목록을 굴린다).
	// 캡처 창구에는 그 까닭을 그대로 넘긴다
	const rejected = (cause: DeckFileProblem | PlayerFault): void => {
		stopInput?.();
		stopInput = null;
		screen?.close();
		screen = null;
		awake?.close();
		awake = null;
		presenterButton?.close();
		presenterButton = null;
		warmUp?.close();
		warmUp = null;
		openPresenter = null;
		showErrorScreen(o.root, cause);
		o.capture.rejected(cause);
	};

	return {
		sceneMode: presenting ? Mode.present() : Mode.capture(),
		advances: presenting,
		watch: {
			opened: () => o.capture.opened(),
			began: (move) => {
				warm('leave');
				awake?.renew();
				o.capture.began(move);
			},
			placed: (move) => o.capture.placed(move),
			// 해시를 먼저 적는다. ready 를 기다리던 쪽이 깨어 주소를 읽을 때 이미 그 자리다
			arrived: (at) => {
				remember?.();
				warm('stand');
				o.capture.arrived(at);
			},
			failed: (at, outcome) => {
				remember?.();
				warm('stand');
				o.capture.failed(at, outcome);
			},
			rejected,
			forgotten: () => o.capture.forgotten()
		},
		linkSource: {
			state,
			onCommand: (order) => {
				if (!presenting || !started) return;
				awake?.renew();
				if (order.action === 'next') o.decks.next();
				else if (order.action === 'prev') o.decks.prev();
				else if (order.action === 'resetClock') clockFrom = o.effects.now();
				// 자리가 없는 「자리로」 명령은 버린다
				else if (order.at !== undefined) o.decks.seek(order.at);
			}
		},
		start: (initialAt, rememberPlace, open, elapsedMs = 0) => {
			if (started) return;
			started = true;
			const deck = mode.deck;
			if (deck instanceof DeckUnopened) {
				rejected(new DeckFileProblem(Detail.of(issuesText(deck.issues)), deck.issues));
				return;
			}
			const hashed = presenting && initialAt !== null ? StopIndex.parse(initialAt) : StopIndex.first();
			const at = hashed instanceof InvalidValue ? StopIndex.first() : hashed;
			if (presenting) {
				clockFrom = o.effects.now() - elapsedMs;
				warmUp = createWarmUp(deckFileJobs(deck, o.files), o.effects);
				remember = rememberPlace;
				awake = keepScreenAwake({ doc: o.root.ownerDocument, effects: o.effects, wake: o.wake });
				screen = o.fullscreen.supported() ? createFullscreenControl({ root: o.root, effects: o.effects, fullscreen: o.fullscreen }) : null;
				openPresenter = () => {
					if (open() === 'opened') {
						presenterButton?.close();
						presenterButton = null;
					} else if (presenterButton === null) {
						presenterButton = showPresenterButton(o.root, () => openPresenter?.());
					}
				};
				const stopKeys = listenPresentKeys(o.root.ownerDocument, {
					handles: (code) => PLAYER_KEYS.includes(code) || code === PRESENTER_KEY || (code === FULLSCREEN_KEY && screen !== null),
					press: (code) => {
						if (code === FULLSCREEN_KEY) screen?.toggle();
						else if (code === PRESENTER_KEY) openPresenter?.();
						else o.decks.key(new KeyPress(KeyCode.of(code)));
					}
				});
				const stopTouch = listenPresentTouch(o.root.ownerDocument, o.decks);
				stopInput = () => {
					stopKeys();
					stopTouch();
				};
			}
			o.decks.open(new DeckMessage(LoadSeq.boot(), deck.source, deck.scenes, deck.themes, at), 'first');
			// 해시가 없던 주소에 토큰과 첫 자리를 단다. 연 덱이 없으면(펴지 못했다) 적을 자리가 없어 그대로다
			if (presenting) rememberPlace();
		},
		close: () => {
			stopInput?.();
			stopInput = null;
			screen?.close();
			screen = null;
			awake?.close();
			awake = null;
			presenterButton?.close();
			presenterButton = null;
			warmUp?.close();
			warmUp = null;
			openPresenter = null;
			remember = null;
		}
	};
}
