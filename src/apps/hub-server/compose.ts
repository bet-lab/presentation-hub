// 허브 서버의 조립. 설정, 알림, 감시 빌드를 서버가 뜰 때 한 번 만들고 라우트가 부를 함수로 묶는다.
import { join } from 'node:path';
import { error } from '@sveltejs/kit';
import { createNotifier } from '../../platform/notify.server.ts';
import { readHubSettings } from '../../platform/settings.server.ts';
import { listDecks, openDeck, type DeckListJson } from '../../slices/deck-catalog/index.server.ts';
import { serveMedia } from '../../slices/media/index.server.ts';
import {
	buildNotice,
	cardDocument,
	createGenerations,
	embedTestPage,
	generationSummary,
	greeting,
	presentDocument,
	sceneMetasOf,
	stageScreen,
	type EmbedPageJson,
	type GenerationsJson,
	type GenerationSummaryJson,
	type OpenedDeckJson,
	type StageScreenJson
} from '../../slices/stage-build/index.server.ts';

type DeckPageInput = { contentRoot: string; generations: GenerationsJson; id: string };

/** 덱을 그 세대의 장면 메타로 열고, 연 결과와 세대를 문서를 짓는 함수(stage-build 의 presentDocument·cardDocument)에 넘긴다 */
async function deckPage(
	o: DeckPageInput,
	document: (p: { generations: GenerationsJson; opened: OpenedDeckJson }) => Promise<Response>
): Promise<Response> {
	const opened = await openDeck({ contentRoot: o.contentRoot, id: o.id, scenes: sceneMetasOf(o.generations) });
	return document({ generations: o.generations, opened });
}

/**
 * 발표 주소(/decks/<id>/present)의 문서. 404·503 과 오류를 실은 문서의 갈림은 stage-build 의 presentDocument 가 한다.
 * 라이브는 설정의 내용 뿌리와 지금 세대를 넘긴다
 */
export function present(o: DeckPageInput): Promise<Response> {
	return deckPage(o, presentDocument);
}

/** 덱 카드의 문서(/decks/<id>/card). 발표 주소와 같은 갈림으로 capture 모드의 문서를 낸다(stage-build 의 cardDocument) */
export function card(o: DeckPageInput): Promise<Response> {
	return deckPage(o, cardDocument);
}

/** 덱 목록 화면(/decks/)이 서버에서 받는 값. playerLimit 는 한 번에 띄우는 카드 플레이어의 수다 */
export type DeckScreenJson = { playerLimit: number };

export type HubApp = {
	/** 장면 화면이 그릴 세대. 첫 빌드가 끝날 때까지 기다린다 */
	stage(): Promise<StageScreenJson>;
	/**
	 * 허브 화면이 지금 세대에서 쓰는 것(세대 id, 테마 정적 검사에 걸린 것, 장면 id). 허브 화면의 레이아웃이 싣고, 덱 목록은 세대 id 를
	 * 빌드 알림의 세대와 견준다. 장면 화면과 같이 첫 빌드가 끝날 때까지 기다린다. 세대가 없거나 마지막 빌드가 실패했을 때의 값은
	 * stage-build 의 generationSummary 가 정한다
	 */
	summary(): Promise<GenerationSummaryJson>;
	/** 플레이어를 넣은 시험용 페이지의 데이터. deck·at 은 주소의 ?deck=·?at= 값이다. 허브 설정이 열지 않았으면 404 를 던진다 */
	embedTestPage(deck: string | null, at: string | null): Promise<EmbedPageJson>;
	/** 발표 주소의 문서. id 는 주소의 덱 id 다. 첫 빌드가 끝날 때까지 기다린다 */
	present(id: string): Promise<Response>;
	/** 덱 카드의 문서(capture 모드). id 는 주소의 덱 id 다. 첫 빌드가 끝날 때까지 기다린다 */
	card(id: string): Promise<Response>;
	/** 덱 목록 화면의 값. 카드 플레이어의 한도는 설정(HUB_CARD_PLAYER_LIMIT)에서 온다 */
	deckScreen(): DeckScreenJson;
	/**
	 * 덱 목록(/decks.json). 내용 뿌리의 덱을 지금 세대의 장면 메타로 연다. 첫 빌드가 끝날 때까지 기다린다.
	 * 세대가 없으면 장면 메타는 빈 목록이다(sceneMetasOf 가 정한다)
	 */
	decks(): Promise<DeckListJson>;
	/** 빌드 알림(SSE). 붙자마자 그때의 상태부터 보낸다 */
	events(): Response;
	/** 세대의 파일 */
	file(generation: string, path: string): Promise<Response>;
	/** 내용 뿌리의 매체(/media/<sha256>). range 는 요청의 Range 머리다 */
	media(sha: string, range: string | null): Promise<Response>;
	/** 열린 알림 연결을 닫는다. 서버가 끝나기 시작할 때 부른다 */
	closeStreams(): void;
	/** 감시와 도는 빌드를 멈춘다 */
	close(): Promise<void>;
};

export function compose(env: NodeJS.ProcessEnv): HubApp {
	const settings = readHubSettings(env);
	const notifier = createNotifier();
	const generations = createGenerations({
		settings,
		builderJs: join(settings.hubRoot, 'build', 'builder.js'),
		onBuild: (event) => notifier.publish(buildNotice(event))
	});
	return {
		stage: async () => stageScreen(await generations.current()),
		summary: async () => generationSummary(await generations.current()),
		embedTestPage: (deck, at) =>
			embedTestPage(settings, {
				current: () => generations.current(),
				openDeck: (o) => openDeck({ contentRoot: settings.contentRoot, ...o }),
				deck,
				at,
				notFound: () => error(404, 'Not Found')
			}),
		present: async (id) => present({ contentRoot: settings.contentRoot, generations: await generations.current(), id }),
		card: async (id) => card({ contentRoot: settings.contentRoot, generations: await generations.current(), id }),
		deckScreen: () => ({ playerLimit: settings.cardPlayerLimit }),
		decks: async () => listDecks({ contentRoot: settings.contentRoot, scenes: sceneMetasOf(await generations.current()) }),
		events: () => notifier.subscribe(generations.current().then(greeting)),
		file: (generation, path) => generations.file(generation, path),
		media: (sha, range) => serveMedia({ contentRoot: settings.contentRoot, sha, range }),
		closeStreams: () => notifier.close(),
		close: async () => {
			notifier.close();
			await generations.close();
		}
	};
}
