// 편집 화면의 목록과 버전 줄에 놓을 작은 그림. 덱을 쓰지 않는 버전까지 든 채로 열고, 청한 모습 하나만 남긴 덱의 파생본을 함께 고른다.
import { openDeckWithTakes } from './decks.server.ts';
import { deckVersionText } from '../slices/content-landing/index.server.ts';
import { openedDeckMediaUses } from '../slices/deck-catalog/index.server.ts';
import { openDeckVersion, openLook } from '../slices/deck-editing/index.server.ts';
import type { MediaShelf } from '../slices/media/index.server.ts';
import { sceneMetasOf, type DerivedMediaJson, type GenerationsJson, type OpenedDeckJson } from '../slices/stage-build/index.server.ts';
import { drawnScene } from '../slices/timeline/index.ts';

/** checkout은 지난 판의 이력을 읽을 작업 폴더다 */
type Place = { checkout: string; contentRoot: string; id: string };

export async function openLookWithMedia<Drawn>(
	{ checkout, contentRoot, id }: Place, query: URLSearchParams, current: GenerationsJson, shelf: MediaShelf,
	draw: (look: { opened: OpenedDeckJson; derived: DerivedMediaJson }, stop: string) => Promise<Drawn>
) {
	const scenes = sceneMetasOf(current);
	return openLook(query, current.generation?.manifest, {
		open: () => openDeckWithTakes({ contentRoot, id, scenes }),
		openAt: async (commit) => (await openDeckVersion({ id, read: () => deckVersionText(checkout, id, commit) }, scenes)).opened,
		drawnScene,
		draw: async (opened, stop) => draw({ opened, derived: await shelf.derived({ contentRoot, uses: openedDeckMediaUses(opened, scenes) }) }, stop)
	});
}
