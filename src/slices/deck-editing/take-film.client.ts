/** 고르기 화면이 버전마다 트는 것. 덱 전체를 그 버전으로 바꿔 틀므로 앞뒤 슬라이드와 이어지는 움직임까지 견준다. */
import type { EditorView } from './editor.client.ts';
import { formatDeck, type DeckJson, type SegmentJson, type TakeJson } from './format.wire.ts';
import { sceneIn, undrawable } from './take-view.client.ts';
import { deckWithTake, withoutTakes } from './takes.client.ts';

export type Film = {
	/** 버전의 id. 버전이 없는 슬라이드면 빈 글이다 */
	id: string;
	take: TakeJson | null;
	/** 앞에 튼 것과 내용이 같으면 같은 이름이다. 플레이어를 이 이름으로 이어서 쓴다. 한꺼번에 주는 것끼리는 서로 다르다 */
	key: string;
	/** 지금 그릴 수 없는 버전이면 null이고 why가 까닭이다 */
	deck: DeckJson | null;
	why: string | null;
	/** 이 슬라이드의 도착이 덱의 몇 번째 자리인지 */
	first: number;
	/** 도착 다음의 단계 수 */
	beats: number;
	/** 덱의 자리 수 */
	stops: number;
};

/** 스스로 넘어가는 시간을 뗀다. 버전마다 다른 때에 넘어가면 같은 단계를 견줄 수 없다 */
function steady(deck: DeckJson): DeckJson {
	if (!deck.segments.some(({ beats }) => beats.some(({ auto }) => auto !== undefined))) return deck;
	return { ...deck, segments: deck.segments.map((segment) => ({ ...segment, beats: segment.beats.map((beat) => {
		const still = { ...beat };
		delete still.auto;
		return still;
	}) })) };
}

function placeIn({ segments }: DeckJson, id: string) {
	let stops = 0;
	let first = 0;
	let beats = 0;
	for (const segment of segments) {
		if (segment.id === id) [first, beats] = [stops, segment.beats.length];
		stops += 1 + segment.beats.length;
	}
	return { first, beats, stops };
}

/**
 * 구간의 버전마다 틀 것을 만드는 함수를 준다. 바로 앞에 만든 것과 내용이 같은 덱은 같은 이름과 같은 값으로 주므로, 쓰는 버전을 바꾸거나
 * 이웃 슬라이드로 넘어가도 틀고 있던 플레이어가 그대로 이어진다
 */
export function createFilms() {
	/** 덱의 글마다 앞에 준 값과 이름. 남긴 모습과 아직 고치지 않은 새 버전처럼 내용이 같은 버전이 둘이면 이름이 둘이다 */
	let before = new Map<string, { deck: DeckJson; keys: string[]; taken: number }>();
	let serial = 0;
	return ({ deck, generation }: Pick<EditorView, 'deck' | 'generation'>, segment: SegmentJson): Film[] => {
		const now: typeof before = new Map();
		const reel = (whole: DeckJson) => {
			const made = steady(whole);
			const text = formatDeck(made);
			const same = now.get(text) ?? { deck: before.get(text)?.deck ?? made, keys: [...before.get(text)?.keys ?? []], taken: 0 };
			now.set(text, same);
			return { deck: same.deck, key: same.keys[same.taken++] ??= `film-${++serial}` };
		};
		const code = { sceneOf: sceneIn(generation), commit: null };
		const films = (segment.takes ?? [null]).map((take): Film => {
			const id = take?.id ?? '';
			const why = take && undrawable({ deck, generation }, segment, take);
			const made = why !== null ? null : take && !take.use ? deckWithTake(deck, segment.id, take.id, code) : withoutTakes(deck);
			if (!made || 'refused' in made) {
				return { id, take, key: `none-${id}`, deck: null, why: why ?? '지금 그릴 수 없습니다.', first: 0, beats: 0, stops: 0 };
			}
			return { id, take, why: null, ...reel(made), ...placeIn(made, segment.id) };
		});
		before = now;
		return films;
	};
}

/**
 * 화면의 단계를 그 버전의 자리로 바꾼다. last는 견주는 버전 가운데 가장 많은 단계 수이고, 단계가 적은 버전은 마지막 단계에서 기다린다.
 * 음수는 앞 슬라이드, last보다 크면 뒤 슬라이드다
 */
export function placeOf({ first, beats, stops }: Film, step: number, last: number): number {
	const at = step < 0 ? first + step : first + (step <= last ? Math.min(step, beats) : beats + step - last);
	return Math.min(Math.max(0, at), Math.max(0, stops - 1));
}

/** 그 자리 앞이나 뒤에 자리가 더 있는지 */
export const beyond = (film: Film, step: number, last: number, by: 1 | -1): boolean =>
	film.deck !== null && (by === 1 ? step < last || placeOf(film, step, last) < film.stops - 1 : step > 0 || placeOf(film, step, last) > 0);
