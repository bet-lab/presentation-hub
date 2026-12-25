// 편집 화면의 목록과 버전 줄에 놓을 작은 그림. 저장된 덱에서 청한 모습을 찾아 그 하나만 든 덱으로 찍는다. 쓰지 않는 버전도 그리지만,
// 찍는 문서에 다른 버전의 글은 없다.
import { openDeckWithTakes } from './decks.server.ts';
import { deckVersionText } from '../slices/content-landing/index.server.ts';
import { openedDeckMediaUses } from '../slices/deck-catalog/index.server.ts';
import { openDeckVersion, pictureDeck, readPictureWant } from '../slices/deck-editing/index.server.ts';
import type { MediaShelf } from '../slices/media/index.server.ts';
import { sceneMetasOf, type DerivedMediaJson, type GenerationsJson, type OpenedDeckJson } from '../slices/stage-build/index.server.ts';
import { drawnScene } from '../slices/timeline/index.ts';

/** checkout은 지난 판의 이력을 읽을 작업 폴더다 */
type Place = { checkout: string; contentRoot: string; id: string };
type Look = { opened: OpenedDeckJson; derived: DerivedMediaJson; stop: string };

/** 덱을 열지 못했으면 연 결과를 그대로 준다. 까닭은 다른 작은 그림과 같은 곳에서 답한다 */
export async function openLook(
	{ checkout, contentRoot, id }: Place, query: URLSearchParams, current: GenerationsJson, shelf: MediaShelf
): Promise<Look | { status: number; message: string }> {
	const want = readPictureWant(query);
	if (!want) return { status: 400, message: '그림 주소가 올바르지 않습니다.' };
	if (!current.generation) return { status: 503, message: '아직 성공한 세대가 없습니다.' };
	const { manifest } = current.generation;
	const { at } = want;
	const scenes = sceneMetasOf(current);
	const opened = at === undefined
		? await openDeckWithTakes({ contentRoot, id, scenes })
		: (await openDeckVersion({ id, read: () => deckVersionText(checkout, id, at) }, scenes)).opened;
	if (!opened.ok) return { opened, derived: [], stop: '0' };
	const found = pictureDeck({ deck: opened.deck, generation: manifest }, want, (look) =>
		drawnScene(look, { scenes: manifest.scenes, failedPins: manifest.failedPins ?? [] }));
	if (found === 'changed') return { status: 409, message: '저장된 덱에 그 모습이 없습니다.' };
	if (found === 'undrawable') return { status: 422, message: '그 버전의 장면을 지금 그릴 수 없습니다.' };
	const drawn = { ok: true as const, deck: found.deck, warnings: [] };
	return { opened: drawn, derived: await shelf.derived({ contentRoot, uses: openedDeckMediaUses(drawn, scenes) }), stop: String(found.stop) };
}
