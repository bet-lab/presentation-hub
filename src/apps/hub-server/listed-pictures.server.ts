/** 라이브의 목록에 놓이는 그림들. 화면이 청하는 것과 같은 자리를 주어, 미리 찍은 그림을 화면이 그대로 받게 한다. */
import { listDecks, openDeck } from '../decks.server.ts';
import type { PictureAhead, ReadThumbnail } from '../../slices/capture/index.server.ts';
import { lookName } from '../../slices/deck-editing/index.server.ts';
import { generationSummary, sceneMetasOf, type GenerationsJson, type ThumbnailTarget } from '../../slices/stage-build/index.server.ts';

type Ports = {
	contentRoot: string;
	/** 세대와 덱 파일을 함께 읽는다. 그동안 반영을 막으므로 짧게 쓴다 */
	read<T>(use: (snapshot: GenerationsJson) => Promise<T>): Promise<T>;
	thumbnail(target: ThumbnailTarget): ReadThumbnail;
	picture(id: string, query: URLSearchParams): ReadThumbnail;
};

/**
 * 장면과 테마를 그리는 코드의 이름. 세대가 바뀌어도 그 장면의 코드가 같으면 같다. 미리 찍을지만 정하므로, 매체의 파생본처럼 여기 없는 것이
 * 달라져 빠뜨린 그림은 사람이 볼 때 찍는다.
 */
function drawing({ generation }: GenerationsJson) {
	const { signatures } = generation?.manifest ?? {};
	const codes = generation?.codes ?? signatures;
	const [scenes, themes] = [new Map(codes?.scenes), new Map(signatures?.themes)];
	return (scene: string, theme: string): string => [codes?.player, scenes.get(scene), themes.get(theme)].join(' ');
}

/** 장면 목록, 덱 카드, 덱마다의 슬라이드 목록 차례다. 슬라이드는 편집 화면의 목록처럼 다 펼친 마지막 단계를 그린다. */
export async function* listedPictures({ contentRoot, read, thumbnail, picture }: Ports): AsyncGenerator<PictureAhead> {
	const { scenes, decks } = await read(async (snapshot) => {
		const nameOf = drawing(snapshot);
		const all = snapshot.generation?.manifest.scenes ?? {};
		return {
			scenes: (generationSummary(snapshot)?.scenes ?? []).map((id) => ({ id, name: JSON.stringify([nameOf(id, 'default'), all[id]?.preview]) })),
			decks: (await listDecks({ contentRoot, scenes: sceneMetasOf(snapshot) })).decks
		};
	});
	for (const { id, name } of scenes) yield { name, read: thumbnail({ scene: id }) };
	for (const { id } of decks) yield { name: null, read: thumbnail({ deck: id, stop: '0' }) };
	for (const { id } of decks) {
		const slides = await read(async (snapshot) => {
			const generation = snapshot.generation?.manifest;
			const opened = await openDeck({ contentRoot, id, scenes: sceneMetasOf(snapshot) });
			if (!generation || !opened.ok) return [];
			const { deck } = opened;
			const nameOf = drawing(snapshot);
			return deck.segments.map((segment, index) => {
				const beat = String(segment.beats.length);
				const look = (id: string) => lookName({ deck, generation: { id } }, { segment, index });
				return { name: `${look(nameOf(segment.scene, deck.theme))}-${beat}`, query: { segment: segment.id, beat, look: look(generation.id) } };
			});
		});
		for (const { name, query } of slides) yield { name, read: picture(id, new URLSearchParams(query)) };
	}
}
