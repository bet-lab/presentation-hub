/** 라이브의 목록에 놓이는 그림을 찾는 배선. 화면이 청하는 것과 같은 자리를 주어, 미리 찍은 그림을 화면이 그대로 받게 한다. */
import { listDecks, openDeckWithTakes } from '../decks.server.ts';
import type { ListedPictures, ReadThumbnail } from '../../slices/capture/index.server.ts';
import { slidePictures } from '../../slices/deck-editing/index.server.ts';
import { drawingNames, sceneMetasOf, type GenerationsJson, type ThumbnailTarget } from '../../slices/stage-build/index.server.ts';

type Ports = {
	contentRoot: string;
	/** 세대와 덱 파일을 함께 읽는다. 그동안 반영을 막으므로 짧게 쓴다 */
	read<T>(use: (snapshot: GenerationsJson) => Promise<T>): Promise<T>;
	thumbnail(target: ThumbnailTarget): ReadThumbnail;
	picture(id: string, query: URLSearchParams): ReadThumbnail;
};

export const listedPictures = ({ contentRoot, read, thumbnail, picture }: Ports): ListedPictures => ({
	lists: () => read(async (snapshot) => ({
		scenes: drawingNames(snapshot).scenes, decks: (await listDecks({ contentRoot, scenes: sceneMetasOf(snapshot) })).decks
	})),
	slides: (id) => read(async (snapshot) => slidePictures(
		await openDeckWithTakes({ contentRoot, id, scenes: sceneMetasOf(snapshot) }), snapshot.generation?.manifest, drawingNames(snapshot).of
	)),
	scene: (scene) => thumbnail({ scene }),
	cover: (deck) => thumbnail({ deck, stop: '0' }),
	slide: (deck, query) => picture(deck, new URLSearchParams(query))
});
