/** 고르기 화면이 버전마다 트는 것. 덱 전체를 그 버전으로 바꿔 틀므로 앞뒤 슬라이드와 이어지는 움직임까지 견준다. */
import type { EditorView } from './editor.client.ts';
import { formatDeck, type DeckJson, type SegmentJson, type TakeJson } from './format.wire.ts';
import { previewDeckFor } from './output.client.ts';
import { sceneIn, undrawable } from './take-view.client.ts';
import { deckWithTake, withoutTakes } from './takes.client.ts';

export type Film = {
	/** 버전의 id. 버전이 없는 슬라이드면 빈 글이다 */
	id: string;
	take: TakeJson | null;
	/** 이것을 틀 플레이어. 바로 앞에 내용이 같은 것을 틀던 플레이어를, 없으면 남는 플레이어를 이어서 쓴다. 한꺼번에 주는 것끼리는 서로 다르다 */
	key: string;
	/** 트는 덱의 이름. 플레이어가 그대로여도 내용이 바뀌면 다르다 */
	reel: number;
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

// 편집기에서는 지금 보는 한 장만 준비한다. 다른 후보들의 덱은 만들거나 직렬화하지 않는다.
export function previewFilm({ deck, generation }: Pick<EditorView, 'deck' | 'generation'>, segment: SegmentJson, id: string) {
	const take = segment.takes?.find((item) => item.id === id);
	if (!take || take.use || undrawable({ deck, generation }, segment, take)) return null;
	const made = deckWithTake(deck, segment.id, id, { sceneOf: sceneIn(generation), commit: null });
	if ('refused' in made) return null;
	const shown = previewDeckFor(made, segment.id);
	return { deck: steady(shown), take, ...placeIn(shown, segment.id) };
}

type Playing = { text: string; deck: DeckJson; key: string; reel: number };

/**
 * 구간의 버전마다 틀 것을 만드는 함수를 준다. 바로 앞에 만든 것과 내용이 같은 덱은 같은 플레이어와 같은 값으로 주므로, 쓰는 버전을 바꾸거나
 * 이웃 슬라이드로 넘어가도 틀던 것이 그대로 이어진다. 나머지도 남는 플레이어에 덱만 바꿔 튼다
 */
export function createFilms() {
	let before: Playing[] = [];
	let serial = 0;
	return ({ deck, generation }: Pick<EditorView, 'deck' | 'generation'>, segment: SegmentJson): Film[] => {
		const code = { sceneOf: sceneIn(generation), commit: null };
		const rows = (segment.takes ?? [null]).map((take) => {
			const why = take && undrawable({ deck, generation }, segment, take);
			const made = why !== null ? null : take && !take.use ? deckWithTake(deck, segment.id, take.id, code) : withoutTakes(deck);
			if (!made || 'refused' in made) return { take, why: why ?? '지금 그릴 수 없습니다.', made: null, text: '' };
			const still = steady(previewDeckFor(made, segment.id));
			return { take, why: null, made: still, text: formatDeck(still) };
		});
		// 내용이 같은 것이 먼저 제 플레이어를 찾아간다. 남긴 모습과 아직 고치지 않은 새 버전처럼 내용이 같은 버전이 둘이면 플레이어도 둘이다.
		const spare = [...before];
		const same = rows.map(({ made, text }) => {
			const at = made ? spare.findIndex((row) => row.text === text) : -1;
			return at < 0 ? undefined : spare.splice(at, 1)[0];
		});
		const playing: Playing[] = [];
		const films = rows.map(({ take, why, made, text }, at): Film => {
			const id = take?.id ?? '';
			if (!made) return { id, take, why, key: `none-${id}`, reel: 0, deck: null, first: 0, beats: 0, stops: 0 };
			const now = same[at] ?? { text, deck: made, key: spare.shift()?.key ?? `film-${++serial}`, reel: ++serial };
			playing.push(now);
			return { id, take, why: null, key: now.key, reel: now.reel, deck: now.deck, ...placeIn(made, segment.id) };
		});
		before = playing;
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
