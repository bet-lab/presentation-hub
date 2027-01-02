// 허브 서버의 조립. 설정, 알림, 감시 빌드를 서버가 뜰 때 한 번 만들고 라우트가 부를 함수로 묶는다.
// 라이브는 내용 뿌리 하나를 감시 빌드한다. 작업 공간(/w/<이름>/)은 문(workspaces 의 WorkspaceGate)이 이름을 워크트리 경로로 풀어
// 열고, 세대 풀(stage-build 의 GenerationPool)이 작업 공간마다 감시 빌드를 돌린다. 문이 돌려준 이름과 경로로 풀의 세대를 잇는다.
// 목록이 자동으로 청한 그림은 기존 감시만 쓴다. 감시가 멈췄으면 문이나 풀의 current 가 503 을 던진다.
import { openInspectionWithMedia, openBakeDeck, openDeckWithMedia, openPdfDeck, openPresentation } from '../open-deck.server.ts';
import { openVersionWithMedia } from '../deck-version.server.ts';
import { openLookWithMedia } from '../look-picture.server.ts';
import { requestApi } from '../requests.server.ts';
import { THEME_CONTRACT, THEME_CONTRACT_DEFAULTS, THEME_FONT_FAMILY_NAMES } from '../../scene-kit/core.ts';
import { libraryApi } from './library-api.server.ts';
import { assetApi } from './asset-api.server.ts';
import { syncPorts } from './sync-media.server.ts';
import { runAuthoring } from './authoring.server.ts';
import { validateSave, withValidatedWriteCandidate } from './validate-write.server.ts';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { error, json } from '@sveltejs/kit';
import { listedPictures } from './listed-pictures.server.ts';
import { createNotifier } from '../../platform/notify.server.ts';
import { onBattery } from '../../platform/power.server.ts';
import { autoSaveDelay, cleanupSettings, liveBakeSettings, picturesAhead, warmsUp, readHubSettings } from '../../platform/settings.server.ts';
import { createWriteService, followRename, guardWorkspaceBuild, presentationTag, requestPictures, savedPicture, writeSettings } from '../../slices/content-landing/index.server.ts';
import { captureMedia } from '../../platform/capture-server.server.ts';
import { capturePdf, capturePng, createBakeVerifier, createPicturesAhead, createThumbnails, samePlaybacks, type ReadThumbnail } from '../../slices/capture/index.server.ts';
import { hubUpdate } from '../../slices/hub-shell/index.server.ts';
import { sceneSources } from '../../slices/references/index.server.ts';
import { contentScenes, previewDeck, readUnusedScenes } from '../../slices/scene-catalog/index.server.ts';
import { makeThemeCandidate, deckThemeRefusal, specimenDeck, specimenPictures } from '../../slices/themes/index.server.ts';
import { expandDeck } from '../../slices/timeline/index.ts';
import {
	deckIdIssue, blockedDeck, checkPreview, createPresentCopies, deckReferences, deckReviewApi, deckSaveApi, keepFormerLooks, keptDeck, openDeckText, reopenedDeck,
	missingSavedPresenter, presentIfSaved, runInput, runPage, runAddress, withRun, type RunAddress, withSavedPresentation, type PresentationQuery, type SavedPresentation
} from '../../slices/deck-editing/index.server.ts';
import { deckSourcePaths, lacksDeck, listDecksForScreen, listSlides, openDeck } from '../decks.server.ts';
import { readLibrary } from '../library.server.ts';
import { bornIn, committedDeckHashes, handoutGrid, segmentMediaUses, type DeckListJson } from '../../slices/deck-catalog/index.server.ts';
import { slideRequests } from '../../slices/requests/index.server.ts';
import {
	bakeCandidates, cleanupDeviceMedia, prepareContentMedia, mediaSourcePaths, mediaTransferPlan, objectHomes, openMediaShelf, withBuiltinSvg, verifyExperimentMedia, verifyReferenceMedia,
	ENCODING, keepEditorOriginals, prepareEditorMedia, unusableDeckMedia, type MediaShelf
} from '../../slices/media/index.server.ts';
import {
	candidateSource,
	baseSceneIn,
	buildErrors,
	cardDocument,
	cleanupGenerations,
	comparisonResponse,
	type ComparisonPorts,
	createDeckExport,
	createDeckPrint,
	createGenerationPool,
	createLiveBakes,
	createPresenterCards,
	createSamePictures,
	createSceneCodes,
	drawingNames,
	editorScreen,
	createSavePreparation,
	ensureInstalled,
	isInstalled,
	embedTestPage,
	generationSummary,
	outsideSources,
	presentDocument,
	presenterDocument,
	protectedRoots,
	sceneLinks,
	sceneMetasOf,
	sceneUse,
	serveGenerationFile,
	settledDrawingNames,
	stageScreen,
	themeNamesOf,
	sweepCandidateFolders,
	thumbnailSource,
	withoutNotes,
	type BuildMemory,
	type CheckedCandidate,
	type FinishedBakeJson,
	type LiveListJson,
	type ThumbnailTarget,
	type DerivedMediaJson,
	type EmbedPageJson,
	type GenerationsJson,
	type GenerationSummaryJson,
	type OpenedDeckJson,
	type StageScreenJson,
	withCopy
} from '../../slices/stage-build/index.server.ts';
import {
	createWorkspaceGate,
	warmRecent,
	listWorkspaces,
	listWorkspacesForBrowser,
	readCheckout,
	requireWorkspace,
	type BrowserWorkspaceListJson
} from '../../slices/workspaces/index.server.ts';

/**
 * shelf 는 매체 창구다. 그 덱이 가리키는 원본의 파생본을 고르는 데 쓴다. base 는 그 덱의 주소가 놓이는 자리(라이브는 /decks/<id>,
 * 작업 공간은 /w/<이름>/decks/<id>)이고, 발표 문서가 여는 발표자 보기와 발표자 보기가 그리는 덱 카드, 편집 화면의 주소를 그 아래에 짓는다.
 * workspace 는 에이전트용 주소에 적을 실험의 이름이고, 라이브에는 없다.
 * copy 는 저장이 끝나지 않은 덱의 발표 사본이다. 있으면 덱 파일 대신 그 글을 열고, 함께 여는 주소에도 사본의 이름을 싣는다
 */
type DeckPageInput = {
	contentRoot: string; generations: GenerationsJson; id: string; shelf: MediaShelf; base: string; workspace?: string;
	copy?: { name: string; text: string; originals: string[] };
	saved?: SavedPresentation; address?: RunAddress;
	frozen?: { root: string; commit: string };
};

/** 덱 주소가 놓이는 자리. 덱 id 꼴이 아니면 그 덱은 열리지 않아(404) 이 주소가 문서에 실리지 않는다 */
const liveDeckBase = (id: string): string => `/decks/${encodeURIComponent(id)}`;
const workspaceDeckBase = (name: string, id: string): string => `/w/${encodeURIComponent(name)}/decks/${encodeURIComponent(id)}`;

const deckInput = (o: DeckPageInput) => ({
	contentRoot: o.contentRoot, id: o.id, scenes: sceneMetasOf(o.generations), text: o.copy?.text, originals: o.copy?.originals, page: o.base, address: o.address
});

/**
 * 덱을 그 세대의 장면 메타로 열고, 그 덱이 가리키는 원본의 파생본 표를 매체 창구에서 받아(관계 파일은 그 내용 폴더에서 읽는다),
 * 연 결과와 세대와 함께 문서를 짓는 함수(stage-build 의 presentDocument·cardDocument)에 넘긴다
 */
async function deckPage(
	o: DeckPageInput,
	document: (p: { generations: GenerationsJson; opened: OpenedDeckJson; derived: DerivedMediaJson }) => Promise<Response>
): Promise<Response> {
	const { opened, derived } = await o.shelf.openHeld(() =>
		openDeckWithMedia(deckInput(o), o.shelf));
	return document({ generations: o.generations, opened, derived });
}

/** 문서에 쓸 파생본과, 라이브인 경우 열린 판을 함께 받는다. */
type DocumentInput = ReturnType<typeof createLiveBakes>['documentInput'];
type PresenterInput = Awaited<ReturnType<DocumentInput>> & { cards?: ReturnType<typeof createPresenterCards> };

/** 굽는 코드는 무거워 노트를 뺀 파일을 청할 때 읽는다. */
const silentHtml = async (html: Uint8Array) => (await import('../../slices/bake/index.server.ts')).rewriteBakedData(html, withoutNotes);

/** 작업 공간의 문서 입력. 판을 견줄 값이 없어 파생본만 고른다 */
const derivedInput = (o: DeckPageInput): DocumentInput =>
	async (_, deck) => ({ derived: await o.shelf.derived({ contentRoot: o.contentRoot, uses: deck.uses }) });

function presentationInput<T extends Awaited<ReturnType<DocumentInput>>>(
	o: DeckPageInput, ask: boolean, read: (...args: Parameters<DocumentInput>) => Promise<T>
) {
	return o.shelf.openHeld(async () => {
		const result = await openPresentation(deckInput(o), ask);
		const { deck, all } = result;
		const source = await runInput(await read(o.generations, deck), () => read(o.generations, all()), result.address);
		return { ...result, source, uses: deck.held, derived: source.derived };
	});
}

/**
 * 발표 주소(/decks/<id>/present)의 문서. 404·503 과 오류를 실은 문서의 갈림은 stage-build 의 presentDocument 가 한다.
 * 라이브 문서는 덱을 한 번만 열고 그 입력 판과 함께 고른 파생본을 쓴다. 작업 공간은 입력 판이 없다.
 */
export async function present(
	o: DeckPageInput,
	documentInput: DocumentInput = derivedInput(o)
): Promise<Response> {
	const { deck, source, address, choice, tag } = await presentationInput(o, true, documentInput);
	const presenter = withCopy(`${o.base}/presenter`, o.copy?.name);
	const references = deckReferences(deck.opened, sceneMetasOf(o.generations), { page: `${o.base}/edit`, workspace: o.workspace });
	const requests = {
		...slideRequests(o.id, o.workspace),
		pictures: requestPictures(deck.opened, drawingNames(o.generations))
	};
	return presentIfSaved(o.saved, tag, () => presentationTag(o), (query) => presentDocument({
		generations: o.generations, opened: deck.opened, presenterDeck: deck.presenter,
		presenter: withRun(presenter + query, address), references, requests, ...source
	}), choice);
}

/**
 * 발표자 보기의 문서(/decks/<id>/presenter). 덱을 그 세대의 장면 메타로 열고, 연 덱의 제목·캔버스·노트와 덱 카드·썸네일의 주소를
 * stage-build 의 presenterDocument 에 넘긴다. 404·503 과 오류를 실은 문서의 갈림은 그쪽이 한다
 */
export async function presenter(
	o: DeckPageInput,
	documentInput: (...args: Parameters<DocumentInput>) => Promise<PresenterInput> = derivedInput(o),
	head = false
): Promise<Response> {
	// 카드는 이 판을 나중에 다시 읽는다. 그 사이 덱이 바뀌어도 처음 연 매체가 남아야 한다.
	const { deck, source, address, choice, tag } = await presentationInput(o, false, documentInput);
	return presentIfSaved(o.saved, tag, () => presentationTag(o), () => presenterDocument({
		generations: o.generations, opened: deck.opened, deck: deck.presenter, tag: deck.tag, frame: withRun(withCopy(`${o.base}/card`, o.copy?.name), address),
		requestPictures: () => requestPictures(deck.opened, drawingNames(o.generations)),
		thumbnails: { ...address, id: o.id, path: `${o.base}/thumbnails`, copy: o.copy?.name }, source, head
	}), choice);
}

/** 덱 카드의 문서(/decks/<id>/card). 발표 주소와 같은 갈림으로 capture 모드의 문서를 낸다(stage-build 의 cardDocument) */
export function card(o: DeckPageInput): Promise<Response> {
	return deckPage(o, cardDocument);
}

/** 작업 공간 화면의 레이아웃 값. 이름은 주소의 글이 아니라 문이 연 작업 공간의 이름이다 */
export type WorkspaceShellJson = { workspace: { name: string }; generation: GenerationSummaryJson };

export type HubApp = {
	/** 설정된 라이브와 이 허브가 관리하는 실험에만 연결한 쓰기 서비스. */
	writes: ReturnType<typeof createWriteService>;
	thumbnail(request: Request, target: ThumbnailTarget): Promise<Response>;
	workspaceThumbnail(name: string, request: Request, target: ThumbnailTarget): Promise<Response>;
	/** 편집 화면의 목록과 버전 줄에 놓을 그림. 저장된 덱에 청한 모습이 없으면 409다 */
	picture(request: Request, id: string): Promise<Response>;
	workspacePicture(name: string, request: Request, id: string): Promise<Response>;
	/** 장면 화면이 그릴 세대. 첫 빌드가 끝날 때까지 기다린다 */
	stage(): Promise<StageScreenJson>;
	/** 편집기는 해당 공간의 세대 하나에서 장면과 미리보기 입력을 함께 받는다. */
	editorStage(): Promise<ReturnType<typeof editorScreen>>;
	workspaceEditorStage(name: string): Promise<ReturnType<typeof editorScreen>>;
	/** 편집 주소의 덱이 없는지. 편집 화면은 없는 덱의 편집기를 열지 않는다. 이름을 바꾼 덱이면 지금 이름으로 move 를 부른다 */
	lacksDeck(id: string, move: (id: string) => never): Promise<boolean>;
	workspaceLacksDeck(name: string, id: string): Promise<boolean>;
	/**
	 * 허브 화면이 지금 세대에서 쓰는 것(세대 id, 테마 정적 검사에 걸린 것, 장면의 id와 이름). 허브 화면의 레이아웃이 싣고, 덱 목록은 세대 id 를
	 * 빌드 알림의 세대와 견준다. 장면 화면과 같이 첫 빌드가 끝날 때까지 기다린다. 세대가 없거나 마지막 빌드가 실패했을 때의 값은
	 * stage-build 의 generationSummary 가 정한다
	 */
	summary(): Promise<GenerationSummaryJson>;
	/** 플레이어를 넣은 시험용 페이지의 데이터. deck·at 은 주소의 ?deck=·?at= 값이다. 허브 설정이 열지 않았으면 404 를 던진다 */
	embedTestPage(deck: string | null, at: string | null): Promise<EmbedPageJson>;
	/** 발표 주소의 문서. id 는 주소의 덱 id 다. 첫 빌드가 끝날 때까지 기다린다 */
	present(id: string, query: PresentationQuery, move: (id: string) => never): Promise<Response>;
	/** 발표자가 열었던 판의 카드. input을 생략한 주소는 지금 덱을 연다. */
	card(id: string, inputs: string[], copy: string | null, query?: URLSearchParams): Promise<Response>;
	/** null은 견본 전용 주소다. 내용 덱은 id로 읽는다. */
	capture(id: string | null, query: URLSearchParams, view: 'capture' | 'stops'): Promise<Response>;
	/** 발표자 보기의 문서(presenter 모드). id 는 주소의 덱 id 다. 첫 빌드가 끝날 때까지 기다린다 */
	presenter(id: string, query: PresentationQuery, head: boolean, move: (id: string) => never): Promise<Response>;
	/**
	 * 덱 목록(/decks.json). 내용 뿌리의 덱을 지금 세대의 장면 메타로 연다. 첫 빌드가 끝날 때까지 기다린다.
	 * 세대가 없으면 장면 메타는 빈 목록이다(sceneMetasOf 가 정한다)
	 */
	decks(): Promise<LiveListJson>;
	/** 모든 덱의 슬라이드(/slides.json). 덱과 그림의 이름을 같은 세대에서 읽는다 */
	slides(): Promise<Response>;
	workspaceSlides(name: string): Promise<Response>;
	/** 라이브가 구워 둔 덱의 HTML 파일(/decks/<id>/offline). zip 이면 ZIP 파일이다. notes 가 false 면 발표자 노트를 뺀다. 작업 공간의 덱은 굽지 않아 주소가 없다 */
	offline(id: string, options?: { notes?: boolean; zip?: boolean; run?: string | null; tag?: string | null; generation?: string | null }): Promise<Response>;
	/**
	 * 덱을 요청할 때마다 파일로 만들어 내려준다(/decks/<id>/export 와 /w/<이름>/decks/<id>/export). 형식과 쪽을 가르는 단위, 발표자 노트를 넣을지는
	 * 요청 본문에 적는다. 라이브에서 전체 슬라이드의 HTML과 ZIP만 offline이 내려주고, 저장한 구성은 여기서 새로 굽는다.
	 */
	exportDeck(request: Request, id: string, workspace?: string): Promise<Response>;
	/** 이 기기의 업데이트 명령이 데이터 폴더에 마지막으로 남긴 결과(/api/hub/update). 스스로 업데이트하지 않으면 null 이다 */
	update(): Promise<Response>;
	/** 빌드 알림(SSE). 붙자마자 그때의 상태부터 보낸다 */
	events(): Response;
	/** 세대의 파일. 라이브와 작업 공간이 같은 캐시에 만든 세대를 id 로 찾는다 */
	file(generation: string, path: string): Promise<Response>;
	/**
	 * 매체(/media/<sha256>). range 는 요청의 Range 머리다. 라이브 내용 뿌리의 매체를 찾는 곳(기기의 매체 폴더, 그 내용 폴더, 이 허브의
	 * 예제 매체)에서 찾는다. 기기의 매체 폴더는 그 리포의 워크트리가 함께 쓰므로 작업 공간에서 들인 매체도 이 주소로 나간다.
	 * 작업 공간의 내용 폴더(media/objects/)에서는 찾지 않는다
	 */
	media(sha: string, range: string | null): Promise<Response>;
	/**
	 * 작업 공간 목록(/workspaces.json). 브라우저로 가는 값이라 기기의 경로를 싣지 않는다. 부를 때마다 목록을 새로 읽고 작업 공간을
	 * 열지 않는다(감시를 시작하지 않는다). 목록을 읽지 못했으면 503 을 던진다
	 */
	workspaces(): Promise<BrowserWorkspaceListJson>;
	/**
	 * 작업 공간(/w/<이름>)을 열고 그 이름을 준다. name 은 주소의 이름이다. 열 수 없으면 404 를 던진다.
	 * 알림과 목록의 자동 썸네일을 뺀 작업 공간 메서드는 모두 이렇게 먼저 한 번 연다. 열면 그 작업 공간의 감시 빌드가 돌고,
	 * 감시 한도에 찼으면 가장 오래 열지 않은 작업 공간의 감시가 멈춘다
	 */
	workspaceHome(name: string): Promise<{ name: string }>;
	/** 작업 공간 화면의 레이아웃 값. 그 작업 공간의 첫 빌드를 기다린다 */
	workspaceShell(name: string): Promise<WorkspaceShellJson>;
	/** 작업 공간의 장면 화면이 그릴 세대. 첫 빌드를 기다린다 */
	workspaceStage(name: string): Promise<StageScreenJson>;
	/** 작업 공간의 덱 목록(/w/<이름>/decks.json). 그 워크트리의 덱을 그 작업 공간의 세대의 장면 메타로 연다 */
	workspaceDecks(name: string): Promise<DeckListJson>;
	/** 작업 공간의 발표 주소의 문서. 그 워크트리의 덱을 그 작업 공간의 세대로 연다 */
	workspacePresent(name: string, id: string, query: PresentationQuery): Promise<Response>;
	/** 작업 공간의 덱 카드의 문서 */
	workspaceCard(name: string, id: string, copy: PresentationQuery): Promise<Response>;
	/** 작업 공간의 캡처 문서. 덱과 주소에서 고른 테마 모두 그 작업 공간의 세대로 검사한다 */
	workspaceCapture(name: string, id: string | null, query: URLSearchParams, view: 'capture' | 'stops'): Promise<Response>;
	/** 작업 공간의 발표자 보기의 문서 */
	workspacePresenter(name: string, id: string, query: PresentationQuery, head?: boolean): Promise<Response>;
	/**
	 * 작업 공간의 빌드 알림(SSE). 작업 공간을 열지 않는다. 감시를 시작하지 않았거나 멈춘 이름, 꼴이 틀린 이름이면 본문 없는 204 다
	 * (브라우저는 다시 붙지 않는다)
	 */
	workspaceEvents(name: string): Response;
	/** 열린 알림 연결을 닫는다(라이브와 작업 공간). 서버가 끝나기 시작할 때 부른다 */
	closeStreams(): void;
	/** 작업 공간의 문을 닫고(더 열지 않는다) 라이브와 작업 공간의 감시와 도는 빌드를 멈춘다 */
	close(): Promise<void>;
};

/** SvelteKit의 서버는 시작 시점 복구를 마친 뒤에만 요청을 받는다. 빌드 중 모듈 분석은 쓰기 권한을 얻지 않는다. */
export async function startHub(env: NodeJS.ProcessEnv, building: boolean): Promise<HubApp> {
	// 강제 종료된 허브가 남긴 검사 사본은 다음 검사가 없어도 치운다.
	await sweepCandidateFolders();
	const hub = compose(env, building);
	await hub.writes.ready;
	return hub;
}

/** 실제로 여는 라이브와 같은 뿌리에서 고정한 커밋만 검사한다. 조립이 끝나도 복구 결과가 나오기 전에는 라이브를 열지 않는다. */
export function compose(env: NodeJS.ProcessEnv, building = false): HubApp {
	const settings = readHubSettings(env);
	const builderJs = join(settings.hubRoot, 'build', 'builder.js');
	const notifier = createNotifier();
	// 세대 파일은 공용 캐시에서 찾는다. 라이브가 복구를 기다릴 때도 별도 작업 공간의 발표는 열 수 있어야 한다.
	const pool = createGenerationPool({ settings, builderJs });
	const gate = createWorkspaceGate({ contentRoot: settings.contentRoot, limit: settings.watchLimit }, {
		start: pool.start,
		stop: pool.stop,
		beforeStart: (name, root) => guardWorkspaceBuild(name, root, pool.pause)
	});
	// 매체를 찾는 곳은 처음 읽을 때 한 번 정한다(그때 내용 뿌리가 git 워크트리인지 읽는다). 작업 공간의 덱도 이 창구에서 파생본을
	// 고른다: 관계 파일은 그 워크트리에서 읽고, 바이트는 /media/ 가 내주는 이 창구에 있는 것만 쓴다
	const shelf = openMediaShelf({ contentRoot: settings.contentRoot, hubRoot: settings.hubRoot }, { readCheckout });
	const { contentRoot, hubRoot, cacheDir } = settings;
	const baseScene = baseSceneIn(hubRoot);
	const options = writeSettings(env);
	const baking = liveBakeSettings(env, settings);
	const presents = createPresentCopies({
		dataDir: baking.dataDir, contentRoot, folder: (path) => outsideSources(path, [hubRoot, contentRoot, cacheDir]),
		changed: () => notifier.publish({ event: 'presents', data: { revision: randomUUID() } })
	});
	const sources = {
		readCheckout, deckSourcePaths,
		mediaSourcePaths: (roots: { hubRoot: string; contentRoot: string }) => mediaSourcePaths(roots, readCheckout)
	};
	// 저장·명령·반영이 빌더의 답과 통과한 그림의 기록을 함께 쓴다
	const memory: BuildMemory = new Map();
	const sceneCodes = createSceneCodes(contentRoot, join(hubRoot, 'build', 'compare-scenes.js'));
	const lookCodes = {
		...sceneCodes,
		samePictures: createSamePictures(
			{ hubRoot, contentRoot, testResources: options.testResources }, { expandDeck, samePlaybacks, serveMedia: shelf.serve }
		)
	};
	/** 라이브의 지금 세대와, 대조할 장면과 테마가 지금 파일의 것인지다. */
	const liveBuild = (source?: { scenes: readonly string[]; theme: string }) =>
		live.read(async ({ generations }) => ({ ...await generations.current(), settled: generations.settled(source) }));
	const review = deckReviewApi(async () => sceneMetasOf(await live.read((active) => active.generations.current())));
	const candidate = (commit: string) => ({ hubRoot, contentRoot, commit, testResources: options.testResources, memory, cacheDir });
	const deckScenes = {
		live: async () => sceneMetasOf(await live.read((active) => active.generations.current())),
		workspace: async (name: string) => sceneMetasOf((await openWorkspace(name)).generations)
	};
	const saving = createSavePreparation(candidate('refs/heads/main'), readCheckout, deckScenes.live);
	const writes: HubApp['writes'] = createWriteService<CheckedCandidate>({ hubRoot, contentRoot }, {
		readCheckout,
		listWorkspaces,
		firstBuild: saving.firstBuild,
		installed: () => isInstalled(contentRoot),
		prepare: saving.prepare,
		readyForDeck: saving.readyForDeck,
		prepareMedia: ({ decks, library, media }, signal) => prepareContentMedia(
			{ hubRoot, contentRoot }, committedDeckHashes(decks), readLibrary(library), { readCheckout, committed: media }, signal
		),
		validate: (commit, referenceBase, sceneFailures) => validateSave(candidate(commit), referenceBase, sceneFailures),
		sync: { ...syncPorts(env, { contentRoot, hubRoot }), notify: () => notifier.publish({ event: 'sync', data: {} }) },
		verifyReferenceMedia: (root, plan) => verifyReferenceMedia(root, plan, readCheckout),
		decks: {
			media: {
				hashes: committedDeckHashes,
				prepare: (contentDir, commonDir, inputs) => prepareEditorMedia(
					{ contentDir, commonDir, hubRoot, inputs, encoding: ENCODING }, { readCheckout, report: () => {} }
				),
				// 저장 검사(validate-write)와 같이 그 저장소의 기기 매체 폴더에서 바이트를 찾는다.
				keep: keepEditorOriginals,
				unusable: (commonDir, files, hashes) => unusableDeckMedia(files, hashes, hubRoot, {
					readCheckout: async () => ({ commonDir, branch: null })
				})
			},
			...deckSaveApi(saving.scenes, deckScenes.workspace),
			noteScenes: deckScenes,
			themeRefusal: deckThemeRefusal,
			presents,
			bornIn,
			workspaceChanged: (name) => pool.publish(name, { event: 'decks', data: { revision: randomUUID() } }),
			workspaceSaved: (name, tags) => pool.publish(name, { event: 'decks', data: { revision: randomUUID(), saved: true, tags } })
		},
		finals: {
			baked: (id, file): Promise<FinishedBakeJson> => live.read((active) => active.finished(id, file)),
			cover: (id, ms) => firstPicture(id, ms),
			pin: (deck) => keptDeck(deck, sceneCodes),
			reopen: async (deck) => reopenedDeck(deck, sceneCodes, sceneMetasOf(await live.read((active) => active.generations.current()))),
			blocked: async (deck) => {
				const current = await live.read((active) => active.generations.current());
				return blockedDeck({ ...deck, themes: themeNamesOf(current) }, sceneMetasOf(current));
			},
			withoutNotes: silentHtml,
			eventRevision: notifier.revision,
			changed: () => notifier.publish({ event: 'finals', data: { revision: randomUUID() } })
		},
		scenes: {
			eventRevision: notifier.revision,
			unused: async (files, requests) => readUnusedScenes({ ...files, presents: await presents.decks() }, requests, {
				hubScenes: join(hubRoot, 'src', 'scenes'), links: async (paths) => sceneLinks(paths, await liveBuild()), library: sceneSources
			}),
			listed: (paths) => contentScenes(join(hubRoot, 'src', 'scenes'), paths),
			pause: presents.pause, resume: presents.resume
		},
		assets: assetApi(hubRoot, readCheckout),
		review: {
			...review,
			build: async (name, paths) => {
				return sceneUse(paths, await liveBuild(), await pool.settled(await requireWorkspace(gate, name)));
			}
		},
		requests: {
			...requestApi(hubRoot, async () => sceneMetasOf(await live.read((active) => active.generations.current()))),
			picture: savedPicture({
				deck: review.presentation,
				live: async (source) => settledDrawingNames(await liveBuild(source)),
				workspace: async (name, source) => settledDrawingNames(await pool.settled(await requireWorkspace(gate, name), source))
			}),
			eventRevision: notifier.revision,
			workspaceEventRevision: pool.eventRevision,
			changed: (data) => notifier.publish({ event: 'requests', data }),
			workspaceChanged: (name, data) => pool.publish(name, { event: 'requests', data }),
			workspaceListChanged: (name) => pool.publish(name, { event: 'request-list', data: {} })
		},
		library: {
			...libraryApi, presents,
			candidate: async (files, draft, catalog, workspace) => {
				const contract = { names: THEME_CONTRACT, defaults: THEME_CONTRACT_DEFAULTS, fontFamilies: THEME_FONT_FAMILY_NAMES };
				const design = await candidateSource(hubRoot, {
					live: liveBuild, experiment: async (name) => (await openWorkspace(name)).generations
				}, workspace, draft.generation, draft.from, files, contract);
				return makeThemeCandidate(libraryApi.themes.read(catalog), design, draft, contract);
			},
			eventRevision: notifier.revision,
			workspaceEventRevision: pool.eventRevision,
			changed: () => notifier.publish({ event: 'library', data: {} }),
			workspaceChanged: (name) => pool.publish(name, { event: 'library', data: {} })
		},
		cleanup: {
			...cleanupSettings(env), cacheDir, cachePath: baking.cachePath, dataDir: baking.dataDir,
			mediaFolder: env.HUB_MEDIA_STORE, plan: mediaTransferPlan, cleanupDeviceMedia, cleanupGenerations,
			sourcePaths: (contentRoot) => protectedRoots({ hubRoot, contentRoot }, sources)
		},
		experiments: {
			prepare: async (root) => (await ensureInstalled(root, root, () => {}, true)) === null,
			authoring: (commit, command, base) =>
				runAuthoring({ ...candidate(commit), captureEngine: settings.captureEngine }, command, base),
			delayMs: autoSaveDelay(env),
			verifyMediaAdd: (root, plan) => verifyExperimentMedia(root, plan, readCheckout),
			builds: {
				pause: pool.pause,
				forget: gate.forget,
				resume: pool.resume,
				errors: async (name) => buildErrors((await openWorkspace(name)).generations)
			}
		},
		landing: {
			withCandidate: (commit, use, reportLibrary, report, remote, interrupted, base) => withValidatedWriteCandidate({
				...candidate(commit), remote, reportLibrary, interrupted, report: (_, brief, deck, failure) => report?.(brief, deck, failure)
			}, use, undefined, base),
			publish: (checked, apply): Promise<boolean | 'external'> => live.read((active) => active.publishValidated(checked.generation, apply)),
			keepLooks: (landed) => keepFormerLooks(landed, lookCodes)
		}
	}, { ...options, building, noteRequests: { dataDir: baking.dataDir } });
	// 라이브의 목록만 미리 찍는다. 작업 공간은 연 사람이 볼 것만 찍는다.
	const ahead = createPicturesAhead({
		enabled: picturesAhead(env, building),
		allowed: async () => !await onBattery(),
		ahead: (...picture) => pictures.ahead(...picture),
		listed: listedPictures({
			contentRoot,
			read: (use) => read(use),
			thumbnail: (target) => thumbnail(new Request('http://localhost/'), target, liveSnapshot),
			picture: (id, query) => picture(new Request('http://localhost/?' + query), id, liveSnapshot)
		})
	});
	const live = writes.startPublication(() => createLiveBakes({
		hubRoot, contentRoot, cacheDir, builderJs, ...baking,
		publish: (notice) => {
			notifier.publish(notice);
			ahead.heard(notice.event);
		},
		...sources,
		objectHomes: () => objectHomes({ hubRoot, contentRoot }, readCheckout),
		list: (scenes) => listDecksForScreen({ contentRoot, scenes }),
		openDeck: openBakeDeck, withoutNotes: silentHtml,
		candidates: (uses) => bakeCandidates(contentRoot, uses),
		select: (uses) => shelf.selectForBake({ contentRoot, uses }),
		derived: (uses) => shelf.derived({ contentRoot, uses }),
		verified: shelf.verified,
		verifier: createBakeVerifier(settings.captureEngine)
	}));
	const firstBuild = () => live.read((active) => active.generations.current());
	void warmRecent({ on: warmsUp(env), contentRoot, limit: settings.watchLimit, after: firstBuild }, gate, pool.current);
	// 시작 복구를 먼저 기다리고, 세대와 실제 덱·관계 파일을 함께 읽는 구간만 반영과 직렬화한다.
	const read = <T>(use: (snapshot: GenerationsJson, input: DocumentInput) => Promise<T>, filesToo?: boolean) =>
		live.read((active) => active.read((snapshot) => use(snapshot, active.documentInput), filesToo));
	/** 목록을 읽기 전에 잡은 알림 판을 싣는다. 작업 공간의 감시가 아직 없으면 빈 판으로 보내 다시 확인하게 한다. */
	const slideResponse = async (revision = '', list: ReturnType<typeof listSlides>) =>
		json(await list, { headers: { 'cache-control': 'no-store', 'X-Hub-Event-Revision': revision } });
	/** 주소에 적힌 발표 사본. 사본이 없으면 undefined 이고 저장된 덱을 연다. */
	const copyOf = (id: string, name: string | null, workspace?: string) => presents.read({ id, workspace }, name);
	/** 라이브의 발표 문서. 사본은 작업 트리의 덱을 읽지 않으므로 반영이 끝나기를 기다리지 않는다. */
	const readPage = (id: string, copy: DeckPageInput['copy'], use: (page: DeckPageInput, input: DocumentInput) => Promise<Response>) =>
		read((generations, input) => use({ contentRoot, generations, id, shelf, base: liveDeckBase(id), copy }, input), copy === undefined);
	const media = withBuiltinSvg(shelf, specimenPictures);
	const cards = createPresenterCards();
	const pictures = createThumbnails({
		cacheDir: settings.cacheDir, engine: settings.captureEngine, serveMedia: captureMedia(media.serve), verifyMedia: media.verified
	});
	type FindCopy = (id: string) => Promise<DeckPageInput['copy']>;
	const saved: FindCopy = async () => undefined;
	/** find 는 덱 파일 대신 열 발표 사본을 준다. 전체 보기의 그림만 쓴다. */
	const comparison = (
		contentRoot: string, scenes: ReturnType<typeof sceneMetasOf>, checkout = contentRoot, find = saved, query = new URLSearchParams(), workspace?: string
	): ComparisonPorts => ({
		open: async (id) => openDeckWithMedia({ ...await find(id), contentRoot, id, scenes, address: runAddress(query), page: runPage(id, workspace) }, shelf),
		hubRoot,
		inspection: (id) => openInspectionWithMedia({ contentRoot, id, scenes }, shelf),
		openVersion: (id, commit) => openVersionWithMedia({ checkout, contentRoot, id, commit, scenes }, shelf),
		specimen: (height, language) => openDeckText(specimenDeck(height, media.refs, language), scenes),
		expand: (deck) => expandDeck(deck, scenes)
	});
	type Snapshot = <T>(use: (snapshot: GenerationsJson, root: string) => Promise<T>) => Promise<T>;
	const liveSnapshot: Snapshot = (use) => read((snapshot) => use(snapshot, contentRoot));
	/** 발표 사본의 그림은 문서와 같이 반영이 끝나기를 기다리지 않는다. */
	const pictureSnapshot = ({ url }: Request): Snapshot => (use) =>
		read((snapshot) => use(snapshot, contentRoot), !new URL(url).searchParams.has('copy'));
	const thumbnailPorts = (contentRoot: string, scenes: ReturnType<typeof sceneMetasOf>, checkout?: string, find?: FindCopy, query?: URLSearchParams, workspace?: string) => ({
		...comparison(contentRoot, scenes, checkout, find, query, workspace),
		preview: previewDeck,
		hashes: (segment: Parameters<typeof segmentMediaUses>[0][number]) =>
			segmentMediaUses([segment], scenes).map(({ ref }) => ref.slice('media:'.length)),
		hasMedia: media.verified
	});
	// 소스를 다시 확인할 때마다 새로 읽는다. 촬영이나 응답을 기다리는 동안에는 쓰기를 막지 않는다.
	const thumbnail = (
		request: Request, target: ThumbnailTarget, withSnapshot: Snapshot, checkout?: string, workspace?: string
	): ReadThumbnail => (document) => withSnapshot((snapshot, contentRoot) => {
		const query = new URL(request.url).searchParams;
		return thumbnailSource(snapshot, target, query, document, thumbnailPorts(
			contentRoot, sceneMetasOf(snapshot), checkout, (id) => copyOf(id, query.get('copy'), workspace), query, workspace
		));
	});
	/** 최종본에 함께 넣을 첫 정지 자리의 그림. 덱 목록의 썸네일과 같은 바이트다 */
	const firstPicture = (id: string, ms: number): ReturnType<typeof pictures.take> =>
		pictures.take(thumbnail(new Request('http://localhost/'), { deck: id, stop: '0' }, liveSnapshot), ms);
	const picture = (request: Request, id: string, withSnapshot: Snapshot, checkout = contentRoot): ReadThumbnail =>
		(document) => withSnapshot((snapshot, contentRoot) => openLookWithMedia(
			{ checkout, contentRoot, id }, new URL(request.url).searchParams, snapshot, shelf,
			(look, stop) => thumbnailSource(snapshot, { deck: id, stop }, new URLSearchParams(), document, {
				...thumbnailPorts(contentRoot, sceneMetasOf(snapshot)), open: async () => look
			})
		));
	/** 작업 공간은 요청마다 한 번만 연다. 목록이 스스로 청한 그림은 이미 도는 감시만 쓴다. */
	const inWorkspace = (name: string, request: Request, source: (withSnapshot: Snapshot, checkout: string) => ReadThumbnail) =>
		pictures.serve(request, {
			async open(signal, fromList) {
				const opened = await requireWorkspace(gate, name, { signal, watchedOnly: fromList });
				return source((use) => pool.read(opened, use), opened.path);
			}
		});
	/** 덱이나 매체 관계 파일을 읽는 구간을 세대와 함께 고정한다. */
	const readWorkspace = async <T>(name: string, use: (input: Omit<DeckPageInput, 'id' | 'base'>, checkout: string) => Promise<T>, options?: Parameters<typeof requireWorkspace>[2]) => {
		const opened = await requireWorkspace(gate, name, options);
		return pool.read(opened, (generations, contentRoot, frozen) => use({ contentRoot, generations, shelf, frozen }, opened.path));
	};
	const readWorkspacePage = (
		name: string, id: string, query: PresentationQuery, use: (page: DeckPageInput) => Promise<Response>
	) => withSavedPresentation(query, (copy, saved, address) => readWorkspace(name, async (input) =>
		use({ ...input, id, base: workspaceDeckBase(name, id), workspace: name, copy: await copyOf(id, copy, name), saved, address })));
	/** 작업 공간을 열고, 파일을 읽지 않는 화면에 지금 세대만 준다. */
	const openWorkspace = async (name: string): Promise<{ name: string; generations: GenerationsJson }> => {
		const opened = await requireWorkspace(gate, name);
		return { name: opened.name, generations: await pool.current(opened) };
	};
	const print = createDeckPrint({
		hubRoot, expandDeck, handoutGrid, engine: settings.captureEngine,
		openDeck: (input) => shelf.openHeld(() => openPdfDeck(input, shelf)),
		readCopy: copyOf,
		capturePng: (input, signal) => capturePng(input, { serveMedia: captureMedia(media.serve), signal }),
		capturePdf: (input, signal) => capturePdf(input, { serveMedia: captureMedia(media.serve), signal })
	});
	// 다시 켠 허브는 첫 세대부터 훑는다. 캐시에서 꺼낸 세대는 알림이 오지 않는다.
	ahead.changed();
	return {
		writes,
		update: () => hubUpdate(baking.dataDir),
		thumbnail: (request, target) => pictures.serve(request, thumbnail(request, target, pictureSnapshot(request))),
		workspaceThumbnail: (name, request, target) => inWorkspace(name, request, (...place) => thumbnail(request, target, ...place, name)),
		picture: (request, id) => pictures.serve(request, picture(request, id, liveSnapshot)),
		workspacePicture: (name, request, id) => inWorkspace(name, request, (...place) => picture(request, id, ...place)),
		editorStage: () => live.read(async (active) => {
			const current = await active.generations.withCommit();
			return editorScreen(current, checkPreview);
		}),
		workspaceEditorStage: async (name) => editorScreen(await pool.withCommit(await requireWorkspace(gate, name)), checkPreview),
		lacksDeck: async (id, move) => followRename(contentRoot, id, await read(() => lacksDeck(contentRoot, id)), { gone: (missing) => missing, move }),
		workspaceLacksDeck: (name, id) => readWorkspace(name, ({ contentRoot }) => lacksDeck(contentRoot, id)),
		stage: () => live.read(async (active) => stageScreen(await active.generations.current(), checkPreview, baseScene)),
		summary: async () => generationSummary(await live.read(
			(active) => active.generations.current(), () => ({ generation: null, lastBuild: null })
		)),
		embedTestPage: (deck, at) =>
			read((snapshot) => embedTestPage(settings, {
				current: async () => snapshot,
				openDeck: (o) => openDeck({ contentRoot, ...o }),
				deck,
				at,
				notFound: () => error(404, 'Not Found')
			})),
		present: (id, query, move) => withSavedPresentation(query, async (copy, saved, address) =>
			followRename(contentRoot, id, await readPage(id, await copyOf(id, copy), (page, input) => present({ ...page, saved, address }, input)),
				{ gone: ({ status }) => status === 404, move })),
		card: async (id, inputs, name, query = new URLSearchParams()) => {
			const address = runAddress(query);
			const copy = await copyOf(id, name);
			return cards.serve(withRun(withCopy(`${liveDeckBase(id)}/card`, name), address), inputs, () => readPage(id, copy, page => card({ ...page, address })), copy !== undefined);
		},
		capture: (id, query, view) => read((generations) =>
			comparisonResponse(generations, id, query, view, comparison(contentRoot, sceneMetasOf(generations)))),
		presenter: (id, query, head, move) => withSavedPresentation(query, async (copy, saved, address) =>
			followRename(contentRoot, id, await readPage(id, await copyOf(id, copy), (page, input) =>
				presenter({ ...page, saved, address }, async (generation, deck) => ({ ...await input(generation, deck), cards }), head)),
				{ gone: (answer) => missingSavedPresenter(saved, answer, address), move })),
		decks: () => live.read((active) => active.decks()),
		slides: () => slideResponse(notifier.revision(), read((generations) =>
			listSlides({ contentRoot, scenes: sceneMetasOf(generations), generation: generations.generation?.manifest.id }))),
		offline: (id, options) => live.read((active) => active.offline(id, options)),
		exportDeck: createDeckExport({
			hubRoot, deckIdIssue, print, live: liveSnapshot,
			workspace: (name, signal) => (use) => readWorkspace(name, ({ generations, contentRoot }) => use(generations, contentRoot), { signal, watchedOnly: false })
		}),
		events: () => notifier.subscribe(live.read((active) => active.greeting(), () => [])),
		file: (generation, path) => serveGenerationFile(cacheDir, generation, path),
		media: async (sha, range) => {
			// 서버를 다시 띄우기 전에 연 탭과 문서를 거치지 않는 화면은 매체 요청으로만 안다.
			await shelf.hold([{ ref: `media:${sha}`, pixels: false }]);
			return media.serve(sha, range);
		},
		workspaces: () => listWorkspacesForBrowser(settings.contentRoot),
		workspaceHome: async (name) => ({ name: (await requireWorkspace(gate, name)).name }),
		workspaceShell: async (name) => {
			const opened = await openWorkspace(name);
			return { workspace: { name: opened.name }, generation: generationSummary(opened.generations) };
		},
		workspaceStage: async (name) => stageScreen((await openWorkspace(name)).generations, checkPreview, baseScene),
		workspaceDecks: (name) => readWorkspace(name, ({ contentRoot, generations }, checkout) =>
			listDecksForScreen({ contentRoot, checkout, scenes: sceneMetasOf(generations) })),
		workspaceSlides: (name) => slideResponse(pool.eventRevision(name), readWorkspace(name, ({ contentRoot, generations }, checkout) =>
			listSlides({ contentRoot, checkout, scenes: sceneMetasOf(generations), generation: generations.generation?.manifest.id }))),
		workspacePresent: (name, id, copy) => readWorkspacePage(name, id, copy, (page) => present(page)),
		workspaceCard: (name, id, copy) => readWorkspacePage(name, id, copy, card),
		workspaceCapture: (name, id, query, view) => readWorkspace(name, ({ generations, contentRoot }, checkout) =>
			comparisonResponse(generations, id, query, view, comparison(contentRoot, sceneMetasOf(generations), checkout, saved, query, name))),
		workspacePresenter: (name, id, copy, head) => readWorkspacePage(name, id, copy, (page) => presenter(page, undefined, head)),
		workspaceEvents: (name) => pool.events({ name }),
		closeStreams: () => {
			notifier.close();
			pool.closeStreams();
			void writes.close();
			ahead.close();
			void pictures.close();
			void live.close();
		},
		close: async () => {
			notifier.close();
			ahead.close();
			// 문을 먼저 닫는다(부르는 때에 닫힌다). 줄 서 있던 열기도 감시를 새로 시작하지 않는다
			await Promise.all([writes.close(), pictures.close(), gate.close(), pool.close(), live.close()]);
		}
	};
}
