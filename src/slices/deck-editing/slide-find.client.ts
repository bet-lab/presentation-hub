/** 모든 덱의 슬라이드에서 찾고, 내용이 같은 것을 묶고, 차례대로 놓는다. 슬라이드 화면과 편집기의 「슬라이드 추가」가 함께 쓴다. */
import { excerpt, fold, line, marked, type Excerpt } from './segment-search.client.ts';
import type { SlideDeckJson, SlideJson, SlideListJson } from './slide-list.wire.ts';

/** 찾아볼 글 하나. rank가 작을수록 먼저 보인다 */
type Written = { rank: number; text: string; folded: string };
/** 목록의 한 장. key는 모든 덱을 통틀어 하나뿐인 이름, index는 덱에서의 차례다 */
export type Slide = SlideJson & { key: string; index: number; deck: SlideDeckJson; written: readonly Written[] };
/** 찾은 한 장. excerpt는 제목 밖에서 맞은 글이고, places는 같은 내용이 있는 자리를 모두 적은 것으로 그 장이 맨 앞이다 */
export type FoundSlide = { slide: Slide; excerpt: Excerpt | null; places: Slide[] };
/** 놓는 차례. 덱 하나만 볼 때 recent와 deck은 그 덱의 차례이고, 검색할 때 recent는 잘 맞는 것부터다 */
export type SlideOrder = 'recent' | 'deck' | 'title';

/** 맞은 자리의 이름. 제목에서 맞은 것을 가장 먼저, 덱 이름에서만 맞은 것을 가장 나중에 놓는다 */
const PLACES = ['제목', '본문', '설명', '노트', '출처', '덱'] as const;
// 「2월 보고」가 「10월 보고」 앞에 온다
const byName = new Intl.Collator('ko', { numeric: true });
const recent = (a: SlideDeckJson, b: SlideDeckJson) => (b.edited ?? 0) - (a.edited ?? 0) || byName.compare(a.title, b.title);

export const slideKey = (deck: string, id: string): string => deck + '/' + id;

type Known = Pick<SlideDeckJson, 'id' | 'title' | 'derivedFrom' | 'since'>;
/**
 * 본 덱이 지금도 그 덱인지. 원본의 이름을 바꾸면 복제한 덱이 그 id를 이어 쓸 수 있고, 그 구간은 id와 내용이 원본과 같다. since는 커밋한
 * 덱의 목록에만 있어 둘 다 알 때 견준다
 */
export const sameDeck = (seen: Known, now: Known): boolean =>
	seen.id === now.id && seen.title === (now.title.trim() || now.id) && seen.derivedFrom === now.derivedFrom &&
	(seen.since === undefined || now.since === undefined || seen.since === now.since);

/** 고른 슬라이드를 새 목록에서 다시 찾는다. 덱의 id는 다른 덱이 이어 쓸 수 있으므로, 고를 때와 덱도 내용도 같은 것만 고른 채로 둔다 */
export const stillPicked = (picked: readonly Slide[], now: ReadonlyMap<string, Slide>): Slide[] => picked.flatMap(({ key, whole, deck }) => {
	const slide = now.get(key);
	return slide?.whole === whole && sameDeck(deck, slide.deck) ? slide : [];
});

/** 읽는 값이 허용한 차례인지 */
export const slideOrder = (value: string | null): SlideOrder => value === 'deck' || value === 'title' ? value : 'recent';

/** 최근에 고친 덱부터. 슬라이드가 없는 덱도 든다 */
export const decksOf = ({ decks }: Pick<SlideListJson, 'decks'>): SlideDeckJson[] => decks.toSorted(recent);

/** 목록의 덱을 차례대로 놓고 슬라이드마다 찾아볼 글을 준비한다. 글자를 칠 때마다 다시 하지 않는다 */
export function slidesOf(list: Pick<SlideListJson, 'decks'>): Slide[] {
	return decksOf(list).flatMap((deck) => deck.slides.map((slide, index) => {
		const places = [[slide.title], slide.texts, [slide.name], slide.notes, [slide.source ?? ''], [deck.title]];
		const written = places.flatMap((texts, rank) => texts.map((text) => ({ rank, text: line(text), folded: fold(line(text)) })).filter(({ text }) => text));
		return { ...slide, key: slideKey(deck.id, slide.id), index, deck, written };
	}));
}

type Match = { slide: Slide; rank: number; text: Written | null };

/** 낱말마다 가장 앞선 자리를 찾아 그 가운데 가장 뒤의 자리로 견준다. 어느 자리에도 없는 낱말이 있으면 null이다 */
function match(slide: Slide, words: readonly string[]): Match | null {
	let rank = 0;
	for (const word of words) {
		const place = slide.written.find(({ folded }) => folded.includes(word));
		if (!place) return null;
		rank = Math.max(rank, place.rank);
	}
	const hits = ({ folded }: Written) => words.filter((word) => folded.includes(word)).length;
	const [text = null] = slide.written.filter((item) => item.rank === rank).sort((a, b) => hits(b) - hits(a));
	return { slide, rank, text: rank === 0 ? null : text };
}

/** 간지마다 적힌 목차처럼, 한 덱의 여러 장이 같은 본문으로 맞았으면 첫 장만 제자리에 두고 나머지를 뒤로 보낸다 */
function repeated(matches: readonly Match[]): Set<Match> {
	const seen = new Set<string>();
	const late = new Set<Match>();
	for (const found of matches) {
		if (found.text?.rank !== PLACES.indexOf('본문')) continue;
		const name = found.slide.deck.id + '\n' + found.text.folded;
		if (seen.has(name)) late.add(found);
		seen.add(name);
	}
	return late;
}

/** 찾는 말을 낱말로 나눈다 */
export const searchWords = (query: string): string[] => fold(line(query)).split(' ').filter(Boolean);

/**
 * 띄어 쓴 낱말이 모두 들어 있는 슬라이드. 낱말마다 다른 자리에 있어도 된다. from은 볼 덱의 id다. 내용이 같은 슬라이드는 먼저 놓일 한
 * 장만 남긴다. 찾는 말 없이 덱 하나를 볼 때는 그 덱의 슬라이드를 모두 놓는다
 */
export function findSlides(slides: readonly Slide[], { query, from, order }: { query: string; from: string | null; order: SlideOrder }): FoundSlide[] {
	const words = searchWords(query);
	const groups = Map.groupBy(slides, ({ same }) => same);
	const matches = slides.flatMap((slide) => from === null || slide.deck.id === from ? match(slide, words) ?? [] : []);
	if (order === 'title') matches.sort((a, b) => byName.compare(a.slide.title, b.slide.title));
	else if (order === 'deck' && from === null) {
		matches.sort((a, b) => byName.compare(a.slide.deck.title, b.slide.deck.title) || a.slide.index - b.slide.index);
	} else if (words.length) {
		const late = repeated(matches);
		matches.sort((a, b) => Number(late.has(a)) - Number(late.has(b)) || a.rank - b.rank);
	}
	const grouped = words.length > 0 || from === null;
	const taken = new Set<string>();
	return matches.flatMap(({ slide, text }) => {
		if (grouped && taken.has(slide.same)) return [];
		taken.add(slide.same);
		return [{
			slide, places: [slide, ...(groups.get(slide.same) ?? []).filter((other) => other !== slide)],
			excerpt: text && { place: PLACES[text.rank], parts: excerpt(text.text, text.folded, words) }
		}];
	});
}

/** 덱마다 한 줄. 줄 안에서는 내용이 같아도 묶지 않고 덱의 차례대로 모두 놓는다 */
export function deckRows(slides: readonly Slide[], order: SlideOrder): { deck: SlideDeckJson; slides: FoundSlide[] }[] {
	const groups = Map.groupBy(slides, ({ same }) => same);
	const rows = [...Map.groupBy(slides, ({ deck }) => deck)].map(([deck, own]) => ({
		deck, slides: own.map((slide) => ({ slide, excerpt: null, places: [slide, ...(groups.get(slide.same) ?? []).filter((other) => other !== slide)] }))
	}));
	return order === 'deck' ? rows.sort((a, b) => byName.compare(a.deck.title, b.deck.title)) : rows;
}

/** 이 슬라이드가 있는 다른 덱의 수. 같은 덱에 두 번 있는 것은 세지 않는다 */
export const otherDecks = ({ slide, places }: FoundSlide): number =>
	new Set(places.flatMap(({ deck }) => deck.id === slide.deck.id ? [] : [deck.id])).size;

/** 제목을 맞은 낱말과 나머지로 나눈다 */
export const titleParts = (title: string, query: string): Excerpt['parts'] => marked(title, fold(title), searchWords(query));
