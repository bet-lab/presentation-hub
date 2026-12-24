// 이력에 든 덱의 판을 지금 세대의 장면과 지금의 파생본으로 연다. 굽기와 PDF는 지난 판을 열지 않으므로 open-deck과 나눈다.
import { deckVersionText } from '../slices/content-landing/index.server.ts';
import { openedDeckMediaUses } from '../slices/deck-catalog/index.server.ts';
import { openDeckVersion } from '../slices/deck-editing/index.server.ts';
import type { MediaShelf } from '../slices/media/index.server.ts';
import type { SceneMetaListJson } from '../slices/stage-build/index.server.ts';

export async function openVersionWithMedia(
	o: { contentRoot: string; id: string; commit: string; scenes: SceneMetaListJson }, shelf: MediaShelf
) {
	const { opened, dropped } = await openDeckVersion({ id: o.id, read: () => deckVersionText(o.contentRoot, o.id, o.commit) }, o.scenes);
	const derived = await shelf.derived({ contentRoot: o.contentRoot, uses: openedDeckMediaUses(opened, o.scenes) });
	return { opened, derived, dropped };
}
