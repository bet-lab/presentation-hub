import type { SceneInput } from '@presentation-hub/scene-kit/core';
import { drawProps } from './draw-props.wire.ts';
import { stageMotions, type Motions } from './animations.client.ts';
import { BootRejected, CaptureMode, EmbedMode, PresentMode, type Boot, type PlayerMode } from './boot.model.ts';
import { readBakedBoot, readBoot } from './boot.wire.ts';
import { createCaptureWindow, installDeckWindow, type DeckWindow } from './capture.client.ts';
import { FontTimeout, type DeckSource } from './deck.values.ts';
import type { LoadSeq, Progress, UpdateRevision } from './scene-input.values.ts';
import {
	DeckMessage,
	DeckRejected,
	DeckReplyTarget,
	KeyPress,
	NoTheme,
	ThemeChange,
	ThemeFiles,
	ThemeLibrary,
	ThemeOutcome,
	type ThemeNotice
} from './deck.model.ts';
import { readElementCommand } from './element-tool.wire.ts';
import { checkLayout, type LayoutChecks } from './layout-check.client.ts';
import { footerWarning } from './page-frame.client.ts';
import { inspectStage } from './inspect.client.ts';
import { navigatorWake, type ScreenWake } from './awake.client.ts';
import { layoutReceipt, readLayoutCommand } from './free-layout.wire.ts';
import { standObjects, type ObjectDeck } from './annotation.client.ts';
import { watchNames } from './object-names.client.ts';
import { answerObjectCandidates, answerObjects, createObjectPicker, type ObjectSpot } from './object-picker.client.ts';
import { objectReply, readObjectQuery, type FoundObject, type ObjectQueryJson } from './object.wire.ts';
import { createPictureSearch, objectsAt } from './picture-object.client.ts';
import { PreviewClose, PreviewConnect, PreviewPlay, PreviewRequest } from './preview.model.ts';
import { migratePreview, migrationRequest } from './preview-migrate.client.ts';
import { createDeckPlayer, type DeckPlayer } from './deck-player.client.ts';
import { documentEffects, firstFrames, foregroundEffects, type StageEffects } from './effects.client.ts';
import { createFrameTiming, type ReadFrameTiming } from './frame-timing.client.ts';
import { ChangeProgress, Load, LoadRejected, ReplyTarget } from './load.model.ts';
import {
	deckRejectedJson,
	deckRejectionMessage,
	errorMessage,
	failedJson,
	mountedJson,
	noticeJson,
	progressReply,
	readHubMessage,
	rejectionMessage,
	sceneInputJson,
	type BakedMediaJson,
	type BootScenes,
	type PlayerReplyJson
} from './message.wire.ts';
import type { ZoomRegion } from './canvas.values.ts';
import { bakedMediaResolver, derivedMediaResolver, unsavedMediaResolver, type MediaResolver } from './media.client.ts';
import { createStageFrame, mountSceneModule, type MountedSceneModule, type StageFrame } from './mount.client.ts';
import type { Job } from './move-drawing.client.ts';
import { SegmentOverlay } from './overlay.model.ts';
import {
	answerSettle,
	detachLinks,
	discardFrame,
	importScene,
	prepareScene,
	removePlaced,
	sameSceneOrThrow,
	settleOn,
	styleScene,
	type Placed,
	type Prepared
} from './place.client.ts';
import { documentFullscreen, type Fullscreen } from './fullscreen.client.ts';
import { createDeckDocument } from './present.client.ts';
import { createRequestDesk, type OpenDesk, type Room } from './request-desk.client.ts';
import { documentRequestHub } from './request-hub.client.ts';
import { Settled } from './ready.model.ts';
import { createReadiness } from './ready.client.ts';
import type {
	Ease,
	ExpandDeck,
	KeyCommand,
	LinkSource,
	MoveProgress,
	OpenPresenter,
	PlaybackInitial,
	PlaybackStep,
	RelayTrace,
	RememberPlace,
	SceneMetaListJson
} from './ports.ts';
import { themePreview } from './theme-preview.client.ts';
import { createThemeStyles, dropThemeFonts, themeFontLoaded, type PreparedTheme } from './theme.client.ts';
import { cacheFile } from './warm-up.client.ts';

// 플레이어. 문서의 모드(부트 값)가 embed 면 부모 창(허브 화면)이 보낸 메시지를 받아 번호를 보고 load 길과 덱 길로 나눈다.
// present·capture 면 부트 값의 덱으로 시작한다(present.client.ts). 허브의 캡처 틀은 부모의 물체 조회만 받는다. 덱과 이동에 생긴 일은
// 어느 모드에서나 캡처 창구(capture.client.ts)에 알린다.
// load 는 장면 하나를 이 파일에서 올린다. load 가 테마를 실었으면 덱 길과 같은 테마 장치(theme.client.ts)로 그 테마를 읽어 두고
// 장면을 올리는 순간에 바꿔 걸며, 싣지 않았으면 테마 없이 올린다. deck·key·theme 은 덱 길(deck-player.client.ts)이 재생에 넣어 그린다.
// 일의 번호와 그만두기(begin), 준비됨(settle)은 이 파일이 가지고 덱 길에 넘긴다. 장면 청크를 부르는 계산한 import() 는 이 파일의
// startPlayer 한 곳에만 있고, 두 길은 그것을 importChunk 로 받는다.
// 가장 큰 seq 의 메시지만 화면에 올리고, 늦게 끝난 앞 일의 결과와 답은 버린다. 닫은 뒤에는 아무것도 올리지 않고 답하지 않는다.

export type PlayerMessageEvent = { readonly data: unknown; readonly origin: string; readonly source: unknown };

/** 플레이어가 쓰는 창의 면. 실제 Window 가 그대로 들어가고, 시험은 이 모양의 가짜를 쓴다. */
export type PlayerWindow = {
	readonly parent: { postMessage(message: unknown, targetOrigin: string): void };
	readonly location: { readonly href: string; readonly origin: string };
	readonly innerWidth: number;
	readonly innerHeight: number;
	readonly devicePixelRatio: number;
	matchMedia?(query: string): MediaQueryList;
	addEventListener(type: 'message', listener: (event: PlayerMessageEvent) => void): void;
	addEventListener(type: 'resize', listener: () => void): void;
	removeEventListener(type: 'message', listener: (event: PlayerMessageEvent) => void): void;
	removeEventListener(type: 'resize', listener: () => void): void;
};

/** 배선이 넘기는 timeline·playback 의 함수(포트). 무대는 받은 JSON 을 그대로 넘기고 돌려받은 JSON 을 읽는다 */
export type PlayerPorts = {
	/** 덱을 편다. 덱은 거절로 답하고, 장면 메타 목록의 꼴이 틀리면 던진다. 플레이어는 둘 다 deck-rejected 로 답한다 */
	expandDeck: ExpandDeck;
	/** 정지 자리로 가는 움직임의 진행도 */
	moveProgress: MoveProgress;
	/** 전환의 이징. 구간을 넘는 이동의 프레임마다 전환의 t 를 그 전환의 이징 이름으로 굽힌다 */
	ease: Ease;
	/** 펴 놓은 덱과 처음 자리로 재생의 처음 상태를 만든다 */
	initialPlayback: PlaybackInitial;
	/** 재생에 사건 하나를 넣어 다음 상태와 효과(프레임·settle·autoAfter·arrived)를 얻는다 */
	stepPlayback: PlaybackStep;
	/** 허브가 보낸 키를 재생의 사건으로 읽는다 */
	keyCommand: KeyCommand;
};

export type PlayerOptions = PlayerPorts & {
	/** 허브가 발표 문서에만 여는 진단 창구. 구운 문서에서는 넘기지 않는다. */
	observeFrames?(read: ReadFrameTiming): void;
	/** 그림 속 물체를 고르는 길. 허브의 문서에만 넘기고, 구운 파일에는 그 코드를 싣지 않는다. */
	objects?: {
		/** 편집 화면이 물은 점의 물체 */
		answer(picture: () => ObjectSpot | null): Promise<FoundObject | null>;
		/** 허브의 장면·테마 틀에서만 같은 출처의 부모가 물체를 물을 수 있다. */
		pictures?: typeof createPictureSearch;
		/** 겹친 물체와 터치로 고를 수 있는 가까운 물체들이다. */
		candidates?: ReturnType<typeof answerObjectCandidates>;
		/** 테마 화면이 캡처 틀에 물은 여백과 글자 값 */
		inspect?: typeof inspectStage;
		/** 발표 화면에서 앱의 주석 도구가 켜진 동안 물체를 고를 수 있게 한다 */
		stand(deck: ObjectDeck): ReturnType<typeof standObjects>;
		/** 캡처 문서에서 장면이 붙인 이름을 읽는 창구를 연다. 장면 검사가 쓴다 */
		check(deck: ObjectDeck, fontFailed: () => boolean): void;
	};
	root: HTMLElement;
	win: PlayerWindow;
	resolver: MediaResolver;
	/** 허브는 확인한 세대 주소로 청크를 불러오고, 구운 문서는 이름으로 내장 모듈을 찾는다 */
	importChunk(url: string): Promise<unknown>;
	/** 파일을 끝까지 받아 브라우저 캐시에 남긴다. 받지 못하면 거절한다 */
	readFile(url: string, signal: AbortSignal): Promise<void>;
	/** 문서에 건 스타일이 읽히면 끝난다. 읽지 못하면 거절한다 */
	styleLoaded(link: HTMLLinkElement): Promise<void>;
	/** 테마 CSS(link)가 싣는 글꼴 파일 하나를 받아 무대에서 쓸 수 있게 되면 끝난다. 받지 못하면 거절한다 */
	fontLoaded(link: HTMLLinkElement, url: string): Promise<void>;
	/** 한도 안에 받지 못한 글꼴 파일을 테마 CSS(link)에서 뗀다. 늦게 와도 그 스타일로는 쓰이지 않는다 */
	dropFonts(link: HTMLLinkElement, urls: readonly string[]): void;
	/** 시계·타이머·프레임·문서 가시성·글꼴 준비. 전역에서 부르지 않고 이것으로 받는다 */
	effects: StageEffects;
	/** 테마 글꼴을 기다리는 한도(부트 값) */
	fontTimeout: FontTimeout;
	/** 문서의 모드(부트 값) */
	mode: PlayerMode;
	/** 문서를 전체화면에 넣고 빼는 길. 발표 문서만 쓴다 */
	fullscreen: Fullscreen;
	/** 기기의 화면을 켜 두는 길. 발표 문서만 쓴다 */
	wake: ScreenWake;
	/** 클립보드에 글을 담는 길. 발표 문서만 쓴다. 담지 못하면 거절한다 */
	copyText(text: string): Promise<void>;
	/** 허브에 요청을 남기는 칸을 만드는 길. 허브의 문서에만 넘긴다. 구운 파일은 보낼 허브가 없고 그 코드도 싣지 않는다 */
	openDesk?: OpenDesk;
	/** 무대 뿌리 안의 CSS 움직임 */
	motions(root: HTMLElement): Motions;
};

/** 띄운 플레이어 */
export type Player = {
	close(): void;
	/** 문서의 창에 두는 캡처 창구 */
	readonly deck: DeckWindow;
	/** 발표 주소의 해시와 발표자 보기를 잇는 쪽에 내는 면 */
	readonly linkSource: LinkSource;
	/**
	 * 배선이 해시의 자리(없으면 null), 해시에 자리를 적는 함수, 발표자 보기를 여는 함수, 발표 시계가 이미 흐른 시간(ms)을 넘겨
	 * 시작한다. 발표 문서는 그 자리에서 부트 값의 덱을 열고 캡처 문서는 첫 자리에서 연다. embed 문서는 할 일이 없다(부모 창의
	 * 메시지를 기다린다). 발표자 보기 문서도 할 일이 없다. 시계를 아직 재지 않았으면 흐른 시간은 null 이다
	 */
	start(initialAt: number | null, remember: RememberPlace, openPresenter: OpenPresenter, elapsedMs?: number | null, relay?: RelayTrace): void;
};

/** 문서 모드에 맞는 입력과 무대를 연다. close로 대기와 듣기를 거둔다. */
export function createPlayer(o: PlayerOptions): Player {
	const doc = o.root.ownerDocument;
	const embedded = o.mode instanceof EmbedMode;
	/** 편집기만 저장하지 않은 파일을 넘긴다. 발표·캡처·구운 문서의 매체 길에는 걸지 않는다 */
	const unsaved = embedded ? unsavedMediaResolver(o.resolver) : null;
	let latest: LoadSeq | null = null;
	/** load 가 올린 장면 */
	let shown: Placed | null = null;
	// 올리기에 성공한 뒤부터 다음 일을 시작할 때까지만 진행도 갱신을 받는다.
	let preview: {
		target: ReplyTarget; input: SceneInput; revision: UpdateRevision | null; drawn?: (progress: Progress) => void;
	} | null = null;
	// 지금 일. 새 일을 시작하거나 닫으면 앞 일을 그만두게 한다(그 일은 올리지 않고 답하지 않는다. 기다리던 장면 스타일도 뗀다)
	let work = new AbortController();
	// 이전 판을 옮기는 일은 그리기와 따로 끊는다. 그리지 못한 장이 있어도 옮긴 값은 보낸다
	let moving = new AbortController();
	// 지금 일의 이동 번호. 새 일마다 하나씩 올린다. 더 큰 번호가 오면 앞 이동의 준비됨(settle)은 취소로 끝난다
	let moves = 0;
	const onlyCurrent = o.mode instanceof CaptureMode && new URLSearchParams(doc.location?.search).has('inspect');
	const effects = onlyCurrent ? foregroundEffects(o.effects) : o.effects;
	const readiness = createReadiness(effects);
	const timing = o.mode instanceof PresentMode && o.observeFrames ? createFrameTiming(o.effects) : undefined;
	if (timing) o.observeFrames?.(timing.snapshot);

	// 답은 허브 화면(부모 창)에만 보낸다. 발표·캡처 문서는 혼자 선 문서라 답할 곳이 없고, 같은 일을 watch 로 안다
	let fontFailed = false;
	const reply = (message: PlayerReplyJson): void => {
		if (message.type === 'font-unavailable') fontFailed = true;
		if (embedded) o.win.parent.postMessage(message, o.win.location.origin);
		// 대체 글꼴로 그렸어도 ready는 끝난다. 촬영할 때만 이 판정을 남긴다.
		if (o.mode instanceof CaptureMode && (message.type === 'font-unavailable' || message.type === 'theme-unavailable')) {
			o.root.dataset.captureFailure = message.type;
		}
	};
	/** 새 일을 시작한다. 앞 일을 그만두게 하고(앞 이동의 settle 도 취소한다) 새 일의 신호와 이동 번호를 돌려준다 */
	const begin = (): Job => {
		preview = null;
		pictures?.clear();
		work.abort();
		work = new AbortController();
		moves += 1;
		readiness.begin(moves);
		return { signal: work.signal, move: moves };
	};
	const release = (): void => {
		if (shown === null) return;
		preview = null;
		const last = shown;
		shown = null;
		removePlaced(last);
	};
	// 캡처 창구는 덱 길에 건너뛰기를 시키고, 덱 길은 덱과 이동에 생긴 일을 창구에 알린다
	const capture = createCaptureWindow({
		stops: () => decks.position()?.total ?? 0,
		seek: (at) => decks.seek(at),
		missing: () => decks.missing()
	});
	/** 창에서 요청 탭이 차지한 자리. 무대는 남은 자리의 가운데에 선다 */
	let taken: Room = { right: 0, bottom: 0 };
	/** 발표 화면이 확대해 보는 영역 */
	let zoom: ZoomRegion | null = null;
	const view = {
		get innerWidth() { return Math.max(1, o.win.innerWidth - taken.right); },
		get innerHeight() { return Math.max(1, o.win.innerHeight - taken.bottom); },
		get devicePixelRatio() { return o.win.devicePixelRatio; },
		get zoom() { return zoom; }
	};
	// 모드마다 다른 행동(시작, 해시, 키, 오류 화면). 덱 길이 알리는 일을 먼저 받고 캡처 창구에 넘긴다
	const page = createDeckDocument({
		root: o.root,
		mode: o.mode,
		effects,
		fullscreen: o.fullscreen,
		files: {
			importChunk: (url) => o.importChunk(url),
			read: (url, signal) => o.readFile(url, signal),
			resolver: (ref) => o.resolver(ref)
		},
		wake: o.wake,
		copyText: (text) => o.copyText(text),
		openDesk: o.openDesk,
		decks: {
			open: (message, outside, place) => decks.open(message, outside, place),
			key: (press) => decks.key(press),
			next: () => decks.next(),
			prev: () => decks.prev(),
			seek: (at) => decks.seek(at),
			position: () => decks.position(),
			arrival: (slide) => decks.arrival(slide),
			find: (place) => decks.find(place),
			slide: (segment) => decks.slide(segment),
			standing: () => decks.standing(),
			cover: (on) => decks.cover(on),
			halt: () => decks.halt(),
			pause: (on) => decks.pause(on),
			loop: (ms, paused) => decks.loop(ms, paused),
			canvas: () => decks.canvas()
		},
		zoom: {
			view,
			show: (region) => {
				zoom = region;
				decks.fit();
			}
		},
		room: (next) => {
			if (next.right === taken.right && next.bottom === taken.bottom) return;
			taken = next;
			// 화면의 단추와 안내도 같은 만큼 비켜선다(player.css)
			o.root.style.setProperty('--ph-side', `${next.right}px`);
			o.root.style.setProperty('--ph-below', `${next.bottom}px`);
			decks.fit();
		},
		capture: capture.watch
	});
	const decks: DeckPlayer = createDeckPlayer({
		timing,
		root: o.root,
		view,
		resolver: unsaved?.resolve ?? o.resolver,
		importChunk: (url) => o.importChunk(url),
		styleLoaded: (link) => o.styleLoaded(link),
		fontLoaded: (link, url) => o.fontLoaded(link, url),
		dropFonts: (link, urls) => o.dropFonts(link, urls),
		effects,
		fontTimeout: o.fontTimeout,
		motions: (root) => o.motions(root),
		expandDeck: o.expandDeck,
		moveProgress: o.moveProgress,
		ease: o.ease,
		initialPlayback: o.initialPlayback,
		stepPlayback: o.stepPlayback,
		keyCommand: o.keyCommand,
		sceneMode: page.sceneMode,
		onlyCurrent: onlyCurrent || (o.mode instanceof CaptureMode && o.mode.onlyAt !== null),
		advances: page.advances,
		retries: page.retries,
		readiness,
		begin,
		reply,
		watch: {
			...page.watch,
			arrived: (at, on) => {
				if (o.mode instanceof CaptureMode) {
					const stage = o.root.querySelector<HTMLElement>('.ph-stage:not([inert])');
					if (stage) {
						const warning = footerWarning(stage);
						if (warning) stage.dataset.footerWarning = warning;
						else delete stage.dataset.footerWarning;
					}
				}
				page.watch.arrived(at, on);
				pictures?.arrived(at);
				stand?.arrived();
			}
		},
		release
	});
	const stand = o.mode instanceof PresentMode ? o.objects?.stand(decks) : undefined;
	if (o.mode instanceof CaptureMode) o.objects?.check(decks, () => fontFailed);
	const captureFrame = o.mode instanceof CaptureMode && !Object.is(o.win, o.win.parent);
	const pictures = o.objects && (embedded || captureFrame)
		? o.objects.pictures?.(o, o.objects, captureFrame ? () => decks.standing() : null)
		: undefined;
	const place = { doc, importChunk: (url: string) => o.importChunk(url), styleLoaded: (link: HTMLLinkElement) => o.styleLoaded(link) };

	/** 비교 기준의 멈춤점으로 등장 번호를 한 번만 푼다. 진행도 갱신도 이 입력을 쓴다. 올리다 던지면 무대 틀과 스타일을 거두고 던진다. */
	const mountOrRemove = (frame: StageFrame, prepared: Prepared, load: Load): { mounted: MountedSceneModule; input: SceneInput } => {
		try {
			const raw = sceneInputJson(load.input);
			const beats = load.beats;
			const mapped = drawProps(prepared.module.scene, raw.props,
				beats === null ? undefined : () => [0, ...beats.map((beat) => beat.value)]);
			if ('error' in mapped) throw new Error(mapped.error);
			const input = { ...raw, props: mapped.props };
			const mounted = mountSceneModule(frame.target, prepared.module, input, o.resolver, (m) =>
				sameSceneOrThrow(m, load.scene.name)
			);
			return { mounted, input };
		} catch (error) {
			discardFrame(frame, prepared.links);
			throw error;
		}
	};

	// load 의 테마를 거는 장치. 덱 길과 같은 것(theme.client.ts)을 같은 손(스타일·글꼴 받기, 한도 타이머)으로 띄운다
	const loadThemes = createThemeStyles({
		doc,
		styleLoaded: (link) => o.styleLoaded(link),
		fontLoaded: (link, url) => o.fontLoaded(link, url),
		dropFonts: (link, urls) => o.dropFonts(link, urls),
		after: (ms, done) => o.effects.after(ms, done),
		fontTimeout: o.fontTimeout
	});

	/**
	 * load 의 장면 하나를 올리고 그 일의 답을 보낸다. load 가 테마를 실었으면 장면 청크를 불러온 뒤, 장면 스타일을 걸기 전에 덱 길과 같은
	 * 차례로 그 테마를 정한다(테마 스타일을 한도까지, 글꼴을 한도까지 기다린다). 새 테마의 스타일은 효력 없이 읽어 두고, 앞 장면을 거두고 새
	 * 장면을 올리는 그 동기 구간에서 바꾼다(arm 이 돌려준 함수. 바꿀 수 있는지는 앞 장면을 거두기 전에 본다). 그래서 장면을 올리기 전까지 문서에서 효력이 있는 테마 스타일은 그리던 장면의 것 그대로이고,
	 * 올리지 못하고 끝나면(장면 스타일을 읽지 못함, 더 새 일, 닫기) 읽어 둔 것만 거둔다(discard). 테마 CSS 를 읽지 못하거나 한도 안에
	 * 읽히지 않으면 테마 없이 올리고(덱 길은 한도에 걸리면 그 이동이 실패한다. 미리보기는 테마 때문에 비지 않게 한다), 받지 못한 테마·글꼴은
	 * 덱 길처럼 끝 답(mounted·failed) 바로 앞에 알린다. 테마를 걸다 던지면(스타일을 문서에 걸지 못함, 한도에 걸린 글꼴을 떼지 못함)
	 * 올리지 않고 그 까닭으로 failed 를 보낸다. 그 밖에는 장면의 준비 약속만 기다린다(덱의 이동이 아니라 프레임·문서의 글꼴을 기다리지
	 * 않고 움직임도 맞추지 않는다). 같은 장면이어도 앞의 것을 destroy 하고 새 청크로 다시 mount 한다. 그만둔 일이면 올리지 않고 답하지 않는다
	 */
	const showLoad = async (load: Load, job: Job): Promise<void> => {
		const { signal } = job;
		const target = load.target();
		let placed: Placed | null = null;
		let theme: PreparedTheme | null = null;
		let notices: readonly ThemeNotice[] = [];
		const answer = (message: PlayerReplyJson): void => {
			for (const notice of notices) reply(noticeJson(load.seq, notice));
			reply(message);
		};
		try {
			let prepared: Prepared | null;
			if (load.theme instanceof ThemeFiles) {
				// 차례: 장면 청크(문서를 바꾸지 않는다) → 테마(효력 없이 읽어 둔다) → 장면 스타일. 청크를 불러오지 못한 load 는 테마를 읽지도
				// 않고, 테마를 기다리는 동안에는 새 장면의 스타일이 문서에 걸리지 않는다
				const module = await importScene(place, load.scene, signal);
				// 불러온 차례와 이 차례 사이에 그 일을 그만뒀을 수 있다. 그만뒀으면 테마를 읽지 않는다
				if (module === null || signal.aborted) return;
				theme = await loadThemes.prepare(load.theme.name, new ThemeLibrary([load.theme]), signal);
				// 테마가 정해진 때 알림을 잡아 둔다. 뒤에서 장면 스타일을 읽지 못해도 그 failed 바로 앞에 알린다
				notices = theme.outcome.notices;
				if (signal.aborted) {
					theme.discard();
					return;
				}
				prepared = await styleScene(place, load.scene, module, signal);
			} else {
				// 테마가 없으면 청크와 장면 스타일을 한 번에 불러온다(덱의 구간과 같은 차례)
				prepared = await prepareScene(place, load.scene, signal);
			}
			const outcome = theme === null ? new ThemeOutcome(new NoTheme(), []) : theme.outcome;
			if (prepared === null) {
				theme?.discard();
				return;
			}
			// 스타일을 다 읽은 차례와 이 차례 사이에 그 일을 그만뒀을 수 있다. 이미 그만둔 신호에 건 처리는 불리지 않으므로 여기서 뗀다
			if (signal.aborted) {
				detachLinks(prepared.links);
				theme?.discard();
				return;
			}
			// 읽어 둔 테마로 바꿀 수 있는지 앞 장면을 거두기 전에 본다. 바꿀 수 없으면(던지면) 붙인 장면 스타일을 떼고 던진다. 그리던 장면과
			// 그 테마는 그대로 두고, 읽어 둔 테마는 아래 catch 가 거둔 뒤 failed 로 답한다
			const reveal = armOrDetach(theme, prepared);
			// 앞 장면(load 의 장면, 덱의 구간)을 거두고, 읽어 둔 테마로 바꾼 뒤 올린다. 이 구간에는 기다림이 없다
			release();
			decks.clear();
			reveal();
			const { canvas } = load.input;
			const frame = createStageFrame({
				root: o.root, view: o.win, canvas, scene: canvas, theme: outcome.theme, overlay: SegmentOverlay.none()
			});
			const { mounted, input } = mountOrRemove(frame, prepared, load);
			const mine: Placed = { mounted, frame, links: prepared.links };
			placed = mine;
			shown = mine;
			const result = await settleOn(Promise.resolve(mine.mounted.ready));
			if (signal.aborted) return;
			// 준비 약속이 거절되면 이 일이 올린 장면을 거둔다. 더 새 일이 이미 갈아 끼웠거나 닫았으면 할 일이 없다
			if (result instanceof Settled) {
				const drawn = pictures?.load(load, mine, prepared.module, input);
				preview = { target, input, revision: null, drawn };
				drawn?.(load.input.progress);
			}
			answerSettle(result, answer, mountedJson(target), (text) => failedJson(target, text), () => {
				if (shown === mine) release();
			});
		} catch (error) {
			// 읽어 두고 올리지 못한 테마 스타일을 거둔다(이미 바꿨으면 할 일이 없다). 그리던 장면의 테마 스타일은 건드리지 않았다
			theme?.discard();
			// 이 일이 올린 것은 거둔다. 더 새 일이 이미 갈아 끼웠거나 닫았으면 할 일이 없다
			if (placed !== null && shown === placed) release();
			if (!signal.aborted) answer(failedJson(target, errorMessage(error)));
		}
	};

	/** 장면을 다시 올리지 않고 갱신한다. 더 새 입력이 오면 앞 약속의 성공과 실패 모두 버린다. */
	const onProgress = async (change: ChangeProgress): Promise<void> => {
		const active = preview;
		if (!active || !shown || change.target.seq.value !== active.target.seq.value ||
			!change.target.scene.is(active.target.scene) || !change.revision.follows(active.revision)) return;
		active.revision = change.revision;
		pictures?.clear();
		let failure: string | undefined;
		try {
			await shown.mounted.update({ ...active.input, progress: change.progress.value });
		} catch (error) {
			failure = errorMessage(error);
		}
		if (preview === active && active.revision === change.revision) {
			if (failure === undefined) active.drawn?.(change.progress);
			reply(progressReply(change, failure));
		}
	};

	/** 문서의 lang 을 받은 덱의 언어로 맞춘다. 발표 문서와 구운 파일은 처음부터 적혀 있다 */
	const speak = ({ deck }: DeckSource): void => {
		const english = typeof deck === 'object' && deck !== null && 'language' in deck && deck.language === 'en';
		doc.documentElement.lang = english ? 'en' : 'ko';
	};

	const onDeck = (message: DeckMessage): void => {
		if (latest !== null && !message.seq.isAfter(latest)) return;
		latest = message.seq;
		speak(message.source);
		decks.open(message);
	};

	/** 번호를 읽었지만 받지 못한 메시지. 더 새 번호면 앞 일을 그만두게 하고 지금 덱을 없앤 뒤 그 번호에 거절로 답한다 */
	const onRejected = (seq: LoadSeq, answer: PlayerReplyJson): void => {
		if (latest !== null && !seq.isAfter(latest)) return;
		latest = seq;
		begin();
		decks.forget();
		reply(answer);
	};

	const onLoad = (load: Load): void => {
		if (latest !== null && !load.seq.isAfter(latest)) return;
		latest = load.seq;
		const job = begin();
		decks.forget();
		void showLoad(load, job);
	};

	// 같은 WindowProxy를 다시 쓰는 문서와 작업 공간을 구분한다. 연결이 바뀌면 앞 화면과 대기도 함께 거둔다.
	let editor: string | null = null;
	let load: number | null = null;
	// 화면을 옮겨 DPR만 바뀌어도 무대와 덮개의 원점을 같은 배치에서 다시 잡는다.
	let density: MediaQueryList | null = null;
	const watchDensity = (): void => {
		density?.removeEventListener('change', onDensity);
		density = editor ? o.win.matchMedia?.(`(resolution: ${o.win.devicePixelRatio}dppx)`) ?? null : null;
		density?.addEventListener('change', onDensity, { once: true });
	};
	const onDensity = (): void => {
		decks.fit();
		watchDensity();
	};
	const connect = (message: PreviewConnect | PreviewClose): void => {
		if (latest && !message.seq.isAfter(latest)) return;
		if (message instanceof PreviewClose && message.document.text !== editor) return;
		latest = message.seq;
		begin();
		moving.abort();
		moving = new AbortController();
		decks.forget();
		decks.clear();
		release();
		load = null;
		editor = null;
		unsaved?.replace([]);
		if (message instanceof PreviewConnect) {
			editor = Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
			reply({ type: 'preview-ready', generation: message.generation.text, document: editor, seq: message.seq.value });
		}
		watchDensity();
	};

	/** 다른 문서나 새 그림으로 넘어갔으면 빈 곳이라는 답도 보내지 않는다. */
	const answerObject = async (query: ObjectQueryJson): Promise<void> => {
		const spot = () => decks.objectSpot(query);
		if (!spot()) return;
		const found = o.objects ? await objectsAt(o.objects, query.choice, spot) : [];
		if (query.document === editor && spot()) o.win.parent.postMessage(objectReply(query, found[0] ?? null, found), o.win.location.origin);
	};

	const onMessage = (event: PlayerMessageEvent): void => {
		if (event.source !== o.win.parent || event.origin !== o.win.location.origin) return;
		if (editor) {
			const request = migrationRequest(event.data, editor, load);
			if (request && load) {
				const source = decks.previewSource(load);
				const answer = (rows: unknown) => o.win.parent.postMessage({ type: 'preview-migrated', ...request.stamp, rows }, event.origin);
				if (!source) answer(null);
				else void migratePreview(source, request.ids, place, moving.signal).then((rows) => {
					answer(load && decks.previewSource(load) === source ? rows : null);
				}).catch(() => answer(null));
				return;
			}
			const command = readLayoutCommand(event.data);
			if (command) {
				if (command.document === editor) {
					void decks.layoutTool(command).then((drawn) => {
						if (drawn && command.document === editor) o.win.parent.postMessage(layoutReceipt(command), event.origin);
					});
				}
				return;
			}
			const element = readElementCommand(event.data);
			if (element) {
				if (element.document === editor) {
					void decks.elementTool(element).then((state) => {
						if (state && state.document === editor) o.win.parent.postMessage(state, event.origin);
					});
				}
				return;
			}
			const query = readObjectQuery(event.data);
			if (query) {
				if (query.document === editor) void answerObject(query);
				return;
			}
		}
		const read = readHubMessage(event.data, o.win.location.href);
		if (read instanceof PreviewConnect || read instanceof PreviewClose) {
			connect(read);
		} else if (read instanceof PreviewRequest) {
			if (read.document.text !== editor || (latest && !read.seq.isAfter(latest))) return;
			if (!read.input && load !== read.load.value) return;
			latest = read.seq;
			load = read.load.value;
			if (read.input) {
				unsaved?.replace(read.files);
				speak(read.input.source);
			}
			decks.preview(read);
		} else if (read instanceof PreviewPlay) {
			if (read.document.text !== editor || (latest && !read.seq.isAfter(latest)) || load !== read.load.value) return;
			latest = read.seq;
			decks.play(read);
		} else if (editor !== null) {
			// 편집기에서 예전 문서의 deck·load·키를 받지 않는다.
			return;
		} else if (read instanceof Load) {
			onLoad(read);
		} else if (read instanceof ChangeProgress) {
			void onProgress(read);
		} else if (read instanceof LoadRejected) {
			const target = read.replyTo;
			if (target instanceof ReplyTarget) onRejected(target.seq, failedJson(target, rejectionMessage(read)));
		} else if (read instanceof DeckMessage) {
			onDeck(read);
		} else if (read instanceof DeckRejected) {
			const target = read.replyTo;
			if (target instanceof DeckReplyTarget) onRejected(target.seq, deckRejectedJson(target.seq, deckRejectionMessage(read)));
		} else if (read instanceof ThemeChange) {
			decks.theme(read);
		} else if (read instanceof KeyPress) {
			decks.key(read);
		}
	};

	const onResize = (): void => {
		shown?.frame.fit();
		decks.fit();
	};

	// 부모 창의 메시지는 embed 문서만 듣는다
	if (embedded) o.win.addEventListener('message', onMessage);
	o.win.addEventListener('resize', onResize);
	return {
		close: () => {
			work.abort();
			moving.abort();
			pictures?.close();
			readiness.close();
			page.close();
			stand?.close();
			decks.forget();
			o.win.removeEventListener('message', onMessage);
			o.win.removeEventListener('resize', onResize);
			density?.removeEventListener('change', onDensity);
			decks.clear();
			release();
			loadThemes.close();
		},
		deck: capture.window,
		linkSource: page.linkSource,
		start: (initialAt, remember, openPresenter, elapsedMs, relay) => page.start(initialAt, remember, openPresenter, elapsedMs, relay)
	};
}

/**
 * 문서의 부트 값(<script type="application/json" id="ph-boot">). 없으면 embed 와 글꼴 한도 15초다.
 * 틀린 부트 값은 허브 서버(발표 주소의 문서를 내는 쪽)나 시험이 넣은 값의 결함이라 던진다. 기본값으로 가면 present·capture 를 뜻한 문서가
 * embed 로 떠서 결함이 숨기 때문이다. 플레이어는 시작하지 않고, 까닭은 문서의 콘솔에 남는다.
 */
export function documentBoot(doc: Document): Boot {
	const script = doc.querySelector('script#ph-boot[type="application/json"]');
	// 발표·캡처 문서의 장면·테마 주소는 문서와 출처가 같은지 문서 주소로 본다
	const read = readBoot(script === null ? null : (script.textContent ?? ''), doc.URL);
	if (read instanceof BootRejected) {
		throw new Error(`부트 값(#ph-boot)의 칸이 맞지 않다: ${read.fields.map((f) => f.text).join(', ')}`);
	}
	return read;
}

/**
 * 읽어 둔 테마에 효력을 줄 채비를 보고 바꾸는 함수를 돌려준다(테마가 없으면 할 일이 없다). 앞 장면을 거두기 전에 부른다. 채비를 보다 던지면
 * 붙여 둔 장면 스타일(prepared.links)을 떼고 던진다
 */
function armOrDetach(theme: PreparedTheme | null, prepared: Prepared): () => void {
	try {
		return theme === null ? () => {} : theme.arm();
	} catch (error) {
		detachLinks(prepared.links);
		throw error;
	}
}

/** 문서에 건 스타일이 읽히기를 기다린다 */
function linkLoaded(link: HTMLLinkElement): Promise<void> {
	if (link.sheet !== null) return Promise.resolve();
	return new Promise((resolve, reject) => {
		link.addEventListener('load', () => resolve(), { once: true });
		link.addEventListener('error', () => reject(new Error(`장면 스타일을 불러오지 못했다: ${link.href}`)), {
			once: true
		});
	});
}

/** 문서의 효과와 재생 포트를 같은 무대에 건다. 구운 파일은 청크를 가져오지 않고 이름으로 내장 모듈을 찾는다. */
function documentPlayer(
	root: HTMLElement,
	win: Window,
	ports: PlayerPorts,
	mode: PlayerMode,
	fontTimeout: FontTimeout,
	resolver: PlayerOptions['resolver'],
	importChunk: PlayerOptions['importChunk'],
	{ observeFrames, objects, openDesk, dropFonts = dropThemeFonts }: Partial<Pick<PlayerOptions, 'observeFrames' | 'objects' | 'openDesk' | 'dropFonts'>> = {}
): Player {
	const effects = documentEffects(win, root.ownerDocument);
	// Chrome은 문서의 첫 프레임이 나오기 전에 푼 그림을 화면에 쓰지 않고, 그릴 때 줄인 크기로 다시 푼다. 그러면 같은 그림의 화소가
	// 달라진다. 바로 뜨는 구운 파일도 허브의 캡처 문서와 같은 화소를 내도록, 캡처 문서는 프레임 둘을 지난 뒤에 장면을 올린다.
	const framed = mode instanceof CaptureMode ? firstFrames(effects) : null;
	const player = createPlayer({
		observeFrames,
		objects,
		root,
		win,
		resolver,
		expandDeck: ports.expandDeck,
		moveProgress: ports.moveProgress,
		ease: ports.ease,
		initialPlayback: ports.initialPlayback,
		stepPlayback: ports.stepPlayback,
		keyCommand: ports.keyCommand,
		importChunk: framed === null ? importChunk : (url) => Promise.all([importChunk(url), framed]).then(([module]) => module),
		readFile: (url, signal) => cacheFile(url, signal),
		styleLoaded: linkLoaded,
		fontLoaded: themeFontLoaded,
		dropFonts,
		effects,
		fontTimeout,
		mode,
		fullscreen: documentFullscreen(root.ownerDocument),
		wake: navigatorWake(win.navigator),
		// 보안 문맥이 아닌 주소(http 로 연 다른 기기의 허브)에는 clipboard 가 없다. async 라 그때도 거절로 답한다
		copyText: async (text) => win.navigator.clipboard.writeText(text),
		openDesk,
		motions: stageMotions
	});
	installDeckWindow(win, player.deck);
	return player;
}

/**
 * 플레이어 문서의 진입점이 부른다. 장면 청크는 이 한 곳의 import() 로 불러온다. 부트 값을 읽고(틀리면 던진다), 창과 문서로
 * 효과 묶음(시계, 타이머, 프레임, 가시성, 글꼴 준비)을 만들어 넘긴다. 테마 글꼴은 문서의 글꼴 목록으로 기다린다(효력을 막아 읽어 둔 스타일의 글꼴은 theme.client.ts 가 문서 밖에서 받는다).
 * ports 는 배선이 넘긴 timeline·playback 의 함수와 매체 해석기(media)다. 부트 값이 파생본 표를 실었으면 영상 원본의 참조를 그 재생용
 * 파생본의 참조로 바꿔 media 에 넘긴다(장면은 언제나 원본을 가리킨다). 캡처 창구(window.__deck)는 모드와 상관없이 창에 둔다.
 * 돌려준 linkSource, 문서의 입력 판(input)과 발표자 보기의 주소(presenter, 발표 문서에 서버가 실은 경로. 없으면 null)를 배선이 presenter-link 에 넘기고,
 * 그것이 읽은 해시의 자리, 해시에 적는 함수, 발표자 보기를 여는 함수로 start 를 부른다. 발표·캡처 문서는 start 에서 부트 값의 덱을
 * 열고, embed 문서는 부모 창의 메시지를 기다린다. 발표자 보기 문서에서는 아무것도 하지 않는다.
 */
export function startPlayer(
	root: HTMLElement,
	win: Window & typeof globalThis,
	ports: PlayerPorts & { media: (ref: string) => string; checks: LayoutChecks }
): Pick<Player, 'linkSource' | 'start'> & { presenter: string | null; input: string | null } {
	const boot = documentBoot(root.ownerDocument);
	// WebKit은 문서 스타일이 늦으면 이때 시작한 이웃 청크까지 기다려야 첫 화면을 그린다.
	// Chrome은 테마 글꼴 응답도 창의 load를 막는다. 글꼴 한도에 걸려 대체 글꼴을 쓸 때는 그 응답을 다시 기다리지 않는다.
	const loaded = boot.mode instanceof PresentMode && root.ownerDocument.readyState !== 'complete'
		? Promise.withResolvers<void>()
		: null;
	const release = (): void => {
		win.removeEventListener('load', release);
		loaded?.resolve();
	};
	if (loaded) win.addEventListener('load', release);
	const importChunk = (url: string) => import(/* @vite-ignore */ url);
	const picker = createObjectPicker(win, async (url) => {
		const response = await fetch(url);
		return response.ok ? response.json() : null;
	});
	const answer = answerObjects(win, picker);
	const player = documentPlayer(root, win, ports, boot.mode, boot.fontTimeout, derivedMediaResolver(boot.derived, ports.media),
		loaded === null ? importChunk : (url) => loaded.promise.then(() => importChunk(url)),
		{
			observeFrames: (read) => Object.defineProperty(win, '__deckFrameTiming', { value: read, configurable: true }),
			openDesk: (desk) => createRequestDesk({ ...desk, hub: documentRequestHub(win, answer, picker) }),
			objects: {
				answer,
				pictures: createPictureSearch,
				candidates: answerObjectCandidates(win, picker),
				inspect: inspectStage,
				stand: (deck) => standObjects(win, picker, deck),
				check: (deck, fontFailed) => {
					Object.defineProperty(win, '__deckObjects', { value: watchNames(deck.standing), configurable: true });
					Object.defineProperty(win, '__deckPreviewTheme', { value: themePreview(root.ownerDocument, deck, fontFailed), configurable: true });
					Object.defineProperty(win, '__deckLayout', { value: (balance: boolean, measured?: (reading: object) => void) =>
						fontFailed() ? '글꼴을 불러오지 못했습니다.' : checkLayout(deck.standing(), balance, ports.checks, measured), configurable: true });
				}
			},
			dropFonts: (link, urls) => {
				dropThemeFonts(link, urls);
				release();
			}
		});
	return { linkSource: player.linkSource, start: player.start, presenter: boot.presenter?.path ?? null, input: boot.input?.text ?? null };
}

/** 구운 파일의 발표자 보기에는 카드 문서 주소가 없다. 발표자 보기가 자체적으로 지금·다음 틀의 주소를 정한다. */
export type BakedPresenterJson = {
	baked?: { deck: string; revision: string };
	title: string;
	canvas: { w: 1280; h: 720 | 800 };
	stops: { segment: number; beat: number; page?: number; notes: string | null; beatNotes: string | null; anchor?: { id: string; progress: number } }[];
};

/** 구운 덱의 ph-data.data. 원본 해시는 덱 안에 지키고, 주소를 줄 때만 aliases 에서 고른 해시로 바꾼다. */
export type BakedDeckDataJson = {
	deck: { [key: string]: unknown };
	sceneMetas: SceneMetaListJson;
	presenter: BakedPresenterJson;
	aliases: Record<string, string>;
};

/** 구운 문서가 내장하는 ph-data 전체. */
export type BakedBootJson = { data: BakedDeckDataJson; media: BakedMediaJson };

/** 구운 덱에서 발표 화면만 세션과 키를 열고, 발표자 창과 그 안의 캡처 틀은 각자 받는 일만 한다. */
type BakedPlayerPorts = PlayerPorts & {
	role: 'stage' | 'presenter';
	linkStage(source: LinkSource): { initialAt: number | null; initialElapsedMs: number | null; publish: RememberPlace; openPresenter: OpenPresenter; relay?: RelayTrace };
	showPresenter(data: unknown): void;
	serveFrame(deck: DeckWindow): void;
};

/** 구운 문서의 최상위 #capture는 키·해시 갱신·틀 운반 없이 촬영한다. 부트 값의 결함은 허브와 같이 던진다. */
export function startBakedPlayer(root: HTMLElement, win: Window, scenes: BootScenes, ports: BakedPlayerPorts): void {
	const doc = root.ownerDocument;
	const read = readBakedBoot(doc.getElementById('ph-data')?.textContent ?? '', Object.keys(scenes));
	if (read instanceof BootRejected) throw new Error(`부트 값(#ph-data)의 칸이 맞지 않다: ${read.fields.map((f) => f.text).join(', ')}`);
	if (ports.role === 'presenter') {
		ports.showPresenter(read.presenter);
		return;
	}
	doc.title = read.title;
	const frame = win.parent !== win;
	const mode = frame || win.location.hash === '#capture' ? new CaptureMode(read.deck) : new PresentMode(read.deck);
	const player = documentPlayer(root, win, ports, mode, FontTimeout.standard(), derivedMediaResolver(read.aliases, bakedMediaResolver(read.media)),
		(name) => Promise.resolve(scenes[name]));
	if (mode instanceof CaptureMode) {
		player.start(null, () => {}, () => 'blocked');
		if (frame) ports.serveFrame(player.deck);
		return;
	}
	const link = ports.linkStage(player.linkSource);
	player.start(link.initialAt, link.publish, link.openPresenter, link.initialElapsedMs, link.relay);
}
