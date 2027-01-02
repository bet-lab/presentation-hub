// 이력에 든 덱의 판을 지금 세대의 장면과 지금의 파생본으로 연다. 굽기와 PDF는 지난 판을 열지 않으므로 open-deck과 나눈다.
import { deckVersionText } from '../slices/content-landing/index.server.ts';
import { openedDeckMediaUses } from '../slices/deck-catalog/index.server.ts';
import { forOutput, openUsedVersion } from '../slices/deck-editing/index.server.ts';
import type { MediaShelf } from '../slices/media/index.server.ts';
import type { SceneMetaListJson } from '../slices/stage-build/index.server.ts';

/** checkout은 이력을 읽을 작업 폴더다. 따라잡기의 충돌을 푸는 동안 contentRoot는 커밋에서 꺼낸 사본이라 이력이 없다. */
export async function openVersionWithMedia(
	o: { checkout: string; contentRoot: string; id: string; commit: string; scenes: SceneMetaListJson }, shelf: MediaShelf
) {
	const { opened: original, dropped } = await openUsedVersion({ id: o.id, read: () => deckVersionText(o.checkout, o.id, o.commit) }, o.scenes);
	const opened = forOutput(original);
	const derived = await shelf.derived({ contentRoot: o.contentRoot, uses: openedDeckMediaUses(opened, o.scenes) });
	return { opened, derived, dropped };
}
