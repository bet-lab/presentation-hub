// 그려 보는 검사(scene-check)에 포트를 건 함수. 두 진입점(check-scenes.ts, content-check.ts)이 stage-build 의 본체에 넘긴다.
// 덱을 펴는 함수는 timeline 의 것(플레이어가 쓰는 것과 같다), 매체는 검사하는 내용 뿌리의 매체를 찾는 곳을 묶은 media 의 창구,
// 캡처 문서는 검사하는 세대와 캡처 모드를 묶은 stage-build 의 플레이어 문서다.
import { openMediaShelf } from '../../slices/media/index.server.ts';
import { checkScenes } from '../../slices/scene-check/index.server.ts';
import { playerDocument, type SceneCheckInputJson, type SceneCheckJson } from '../../slices/stage-build/index.server.ts';
import { expandDeck } from '../../slices/timeline/index.ts';
import { readCheckout } from '../../slices/workspaces/index.server.ts';

export const drawScenes = (o: SceneCheckInputJson): Promise<SceneCheckJson> => {
	const shelf = openMediaShelf({ contentRoot: o.contentRoot, hubRoot: o.hubRoot }, { readCheckout });
	return checkScenes(
		{ generationDir: o.generationDir, manifest: o.manifest, scenes: o.scenes },
		{
			expandDeck,
			readMedia: (sha256) => shelf.read(sha256),
			captureDocument: (deck) =>
				playerDocument({
					generation: { dir: o.generationDir, manifest: o.manifest, themeErrors: [] },
					mode: 'capture',
					opened: { ok: true, deck, warnings: [] },
					// 그려 보는 검사는 원본을 그대로 쓴다(readMedia 가 원본의 바이트를 준다)
					derived: []
				})
		}
	);
};
