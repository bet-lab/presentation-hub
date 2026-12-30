// 그려 보는 검사(scene-check)에 포트를 건 함수. 두 진입점(check-scenes.ts, content-check.ts)이 stage-build 의 본체에 넘긴다.
// 덱을 펴는 함수는 timeline 의 것(플레이어가 쓰는 것과 같다), 매체는 검사하는 내용 뿌리의 매체를 찾는 곳을 묶은 media 의 창구,
// 캡처 문서는 검사하는 세대에 검사가 지은 덱을 실은 stage-build 의 캡처 문서다(매체는 원본을 그대로 쓴다).
import { watchImageDecoding, withCaptureBrowser } from '../../platform/capture-browser.server.ts';
import { captureMedia } from '../../platform/capture-server.server.ts';
import { captureScreens } from '../../slices/capture/index.server.ts';
import { skippedThemes } from '../../slices/content-landing/index.server.ts';
import { readThemeFolder } from '../../slices/themes/index.server.ts';
import { openMediaShelf } from '../../slices/media/index.server.ts';
import { checkScenes, overflowsInPage } from '../../slices/scene-check/index.server.ts';
import { captureDocument, type SceneCheckInputJson, type SceneCheckJson } from '../../slices/stage-build/index.server.ts';
import { expandDeck } from '../../slices/timeline/index.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';

export const drawScenes = async (o: SceneCheckInputJson): Promise<SceneCheckJson> => {
	const shelf = openMediaShelf({ contentRoot: o.contentRoot, hubRoot: o.hubRoot }, { readCheckout });
	const skip = await skippedThemes(o.contentRoot, readThemeFolder);
	return withCaptureBrowser('chromium', (withPage) => checkScenes(
		{ generationDir: o.generationDir, manifest: o.manifest, scenes: o.scenes },
		{
			expandDeck, skip,
			captureScreens: (input) => captureScreens(input, withPage, overflowsInPage, watchImageDecoding),
			hasMedia: shelf.has,
			serveMedia: captureMedia(shelf.serve),
			captureDocument: (deck) => captureDocument({ generationDir: o.generationDir, manifest: o.manifest, deck })
		}
	));
};
