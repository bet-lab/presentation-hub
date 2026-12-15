// 허브 서버의 조립. 설정, 알림, 감시 빌드를 서버가 뜰 때 한 번 만들고 라우트가 부를 함수로 묶는다.
import { join } from 'node:path';
import { error } from '@sveltejs/kit';
import { createNotifier } from '../../platform/notify.server.ts';
import { readHubSettings } from '../../platform/settings.server.ts';
import { openDeck } from '../../slices/deck-catalog/index.server.ts';
import { serveMedia } from '../../slices/media/index.server.ts';
import {
	buildNotice,
	createGenerations,
	embedTestPage,
	greeting,
	stageScreen,
	type EmbedPageJson,
	type StageScreenJson
} from '../../slices/stage-build/index.server.ts';

export type HubApp = {
	/** 장면 화면이 그릴 세대. 첫 빌드가 끝날 때까지 기다린다 */
	stage(): Promise<StageScreenJson>;
	/** 플레이어를 넣은 시험용 페이지의 데이터. deck·at 은 주소의 ?deck=·?at= 값이다. 허브 설정이 열지 않았으면 404 를 던진다 */
	embedTestPage(deck: string | null, at: string | null): Promise<EmbedPageJson>;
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
		embedTestPage: (deck, at) =>
			embedTestPage(settings, {
				current: () => generations.current(),
				openDeck: (o) => openDeck({ contentRoot: settings.contentRoot, ...o }),
				deck,
				at,
				notFound: () => error(404, 'Not Found')
			}),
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
