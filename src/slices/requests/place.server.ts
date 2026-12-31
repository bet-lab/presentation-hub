/** 저장 검사와 같은 판에서 대상의 이름을 찾는다. 이름을 찾지 못해도 요청은 그대로 읽고 답할 수 있다. */
import type { RequestPlaceJson } from './place.wire.ts';
import type { RequestTargetJson } from './request.wire.ts';

type Segment = { id: string; beats: readonly { at: number }[] };
type Deck<S> = { id: string; title: string; canvas: { w: number; h: number }; segments: readonly S[] };
type Source<S, I, T> = {
	refs: { ok: false } | { ok: true; value: {
		items: readonly I[]; sets: readonly { id: string; name: string; members: readonly { item: string; piece?: string }[] }[];
	} };
	themes: readonly { meta: T }[];
	presentations?: readonly (Deck<S> | null)[];
	decks: readonly ({ ok: false } | { ok: true; deck: Deck<S> })[];
	scenes: readonly { id: string; name: string }[];
};
type Names<S, I, T> = {
	segmentTitle(segment: S): string;
	pieceName(item: I, piece: string): string;
	/** 참고를 모을 때 담은 그림의 주소. 그림이 없는 참고도 있다 */
	capture(item: I, piece?: string): string | undefined;
	/** 테마의 견본을 적는 말 */
	specimenLanguage(theme: T): 'ko' | 'en';
};

export function requestPlaces<S extends Segment, I extends { id: string; title: string }, T extends { id: string; name: string }>(
	source: Source<S, I, T>, names: Names<S, I, T>
) {
	const { refs, themes, decks, scenes } = source;

	function onSlide(deck: Deck<S>, target: { segment: string; beat?: number }): RequestPlaceJson {
		const at = deck.segments.findIndex(({ id }) => id === target.segment);
		if (at < 0) return {};
		const segment = deck.segments[at];
		const beat = target.beat === undefined ? 0 : segment.beats.findIndex((entry) => entry.at === target.beat) + 1 || undefined;
		const place = { name: names.segmentTitle(segment), number: at + 1, canvas: deck.canvas };
		if (beat === undefined) return place;
		// 슬라이드마다 도착이 하나 있고 그 뒤로 멈춤점이 이어진다.
		const shown = source.presentations?.find((entry) => entry?.id === deck.id) ?? deck;
		const index = shown.segments.findIndex(({ id }) => id === segment.id);
		if (index < 0) return { ...place, beat };
		return { ...place, beat, stop: shown.segments.slice(0, index).reduce((sum, { beats }) => sum + 1 + beats.length, beat) };
	}

	function onItem(id: string, piece?: string): RequestPlaceJson | null {
		const item = refs.ok ? refs.value.items.find((entry) => entry.id === id) : undefined;
		return item ? { name: item.title, image: names.capture(item, piece), ...(piece && { piece: names.pieceName(item, piece) }) } : null;
	}

	return (deckId: string | null, target: RequestTargetJson): RequestPlaceJson | null => {
		if ('segment' in target || 'scene' in target) {
			const opened = decks.find((entry) => entry.ok && entry.deck.id === deckId);
			const deck = opened?.ok ? opened.deck : undefined;
			const place = 'segment' in target ? deck && onSlide(deck, target) : { name: scenes.find(({ id }) => id === target.scene)?.name };
			return deck || place?.name ? { deck: deck?.title, ...place } : null;
		}
		if ('item' in target) return onItem(target.item, target.piece);
		if ('theme' in target) {
			const theme = themes.find(({ meta }) => meta.id === target.theme);
			return theme ? { name: theme.meta.name, ...(names.specimenLanguage(theme.meta) === 'en' && { lang: 'en' as const }) } : null;
		}
		if ('library' in target) return null;
		const set = refs.ok ? refs.value.sets.find(({ id }) => id === target.set) : undefined;
		const [first] = set?.members ?? [];
		return set ? { name: set.name, image: first && onItem(first.item, first.piece)?.image } : null;
	};
}
