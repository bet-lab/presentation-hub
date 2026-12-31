/** 실험을 견줄 때 쓰는 덱의 판독과 이름이다. 장면 선언과 매체는 합칠 때 검사한다. */
import { deckDifference } from './deck-difference.wire.ts';
import { readDeckShape } from './deck.wire.ts';
import type { DeckJson } from './format.wire.ts';
import type { SceneMetaListJson } from './ports.ts';
import { readOrder } from './run-order.wire.ts';
import { outputDeck } from './output.client.ts';
import { segmentTitle } from './segment-title.wire.ts';

export function deckReviewApi(live: () => Promise<SceneMetaListJson>) {
	return {
		/** 지난 판의 덱도 지금 판으로 읽는다. 덱의 꼴이 아니거나 폴더와 id가 다르면 null이다. */
		deck: (text: string, id: string): DeckJson | null => {
			const read = readDeckShape(text, { id });
			return read.ok ? read.deck : null;
		},
		presentation(text: string, id: string, run?: string, order?: string) {
			const read = readDeckShape(text, { id });
			if (!read.ok) return null;
			const selected = order === undefined ? run : readOrder(order);
			if (selected === null) return null;
			const shown = outputDeck(read.deck, selected);
			if (shown === read.deck) return shown;
			const ids = new Set(shown.segments.map(row => row.id));
			const excludedIds = read.deck.segments.filter(row => !ids.has(row.id)).map(row => row.id);
			return { ...shown, excludedIds };
		},
		difference: deckDifference,
		/** 장면 선언을 읽지 못해도 구간의 글이나 장면 id로 부른다. */
		name: async (segment: Parameters<typeof segmentTitle>[0]) => {
			const { scenes } = await live().catch((): SceneMetaListJson => ({ scenes: [] }));
			return segmentTitle(segment, scenes.find(({ id }) => id === segment.scene));
		}
	};
}
