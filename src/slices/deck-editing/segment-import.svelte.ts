/** 가져올 덱과 거기서 고른 슬라이드 */
import type { EditorActions } from './editor.client.ts';
import type { DeckJson } from './format.wire.ts';
import { openSource, pickSlides } from './segment-import.client.ts';
import { deckChoices, type DeckChoice } from './segment-send.client.ts';

export function createSource(actions: EditorActions) {
	let decks = $state.raw<DeckChoice[] | null | 'failed'>(null);
	/** 고른 덱. 읽는 동안에도 이름은 안다 */
	let at = $state.raw<DeckChoice | null>(null);
	let deck = $state.raw<DeckJson | null>(null);
	let failed = $state(false);
	let picked = $state.raw<string[]>([]);
	let anchor: string | null = null;
	let turn = new AbortController();

	/** 앞에 읽던 것을 거두고 새로 읽는 동안 쓸 신호다. */
	function next() {
		turn.abort();
		turn = new AbortController();
		return turn.signal;
	}

	function drop(to: DeckChoice | null) {
		const signal = next();
		at = to;
		deck = anchor = null;
		failed = false;
		picked = [];
		return signal;
	}

	return {
		get decks() { return decks; },
		get at() { return at; },
		get deck() { return deck; },
		get failed() { return failed; },
		get picked() { return picked; },
		/** 슬라이드가 있는 다른 덱을 읽는다. 읽는 동안 다른 것을 시작했으면 null이다 */
		async readDecks() {
			const signal = drop(null);
			decks = null;
			const { deck: { id }, workspace } = actions.current();
			const read = await deckChoices({ id, workspace }, signal);
			if (signal.aborted) return null;
			const found = read?.filter(({ segmentCount }) => segmentCount > 0) ?? [];
			decks = read ? found : 'failed';
			return found;
		},
		async open(choice: DeckChoice) {
			if (at?.id === choice.id && !failed) return;
			const signal = drop(choice);
			const { workspace, generation } = actions.current();
			const read = await openSource({ id: choice.id, workspace }, generation.sceneMetas, signal);
			if (signal.aborted) return;
			deck = read;
			failed = !read;
		},
		leave() {
			drop(null);
		},
		/** 마지막으로 누른 슬라이드. 이어 고르기는 여기서 시작한다. 모두 해제하면 잊는다 */
		get anchor() { return anchor; },
		pick(id: string, from: string | null) {
			if (!deck) return;
			picked = pickSlides(deck, picked, id, from);
			anchor = id;
		},
		all() {
			if (!deck) return;
			const every = picked.length === deck.segments.length;
			picked = every ? [] : deck.segments.map(({ id }) => id);
			if (every) anchor = null;
		},
		stop: () => turn.abort()
	};
}

export type Source = ReturnType<typeof createSource>;
