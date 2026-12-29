/** 비교 화면의 상태다. 고른 구간, 두 쪽의 그림, 견준 결과, 적어 둔 글을 한곳에 둔다. 컴포넌트를 만드는 동안 부른다. */
import { onMount, untrack } from 'svelte';
import { askText, quiet, returnedText, type AskNote } from './change-list.client.ts';
import { changedValues, type ChangedValue, type EditorNames, type SceneMeta } from './changed-values.wire.ts';
import { approvable, building, createReview, started, type OpenEvents } from './changes.client.ts';
import type { ChangeSide, ChangesJson, DeckChange, SegmentChange } from './changes.wire.ts';
import { openDeckPictures, type DeckPictures } from './deck-pictures.client.ts';
import { loadDeckSettings } from './deck-settings.client.ts';
import { createNotes, doubted, MOST, placeKey, tabStorage, type Draft, type NotesState } from './notes.client.ts';
import { createPictures, type Picture } from './picture-queue.client.ts';
import { placeSearch, readPlace, type Place } from './place.client.ts';
import { firstDifference, samePicture } from './same-picture.client.ts';

export type ReviewInput = {
	name: string; base: string;
	/** 화면을 연 주소의 ? 뒤. 그 뒤의 자리는 move로 주소에 적는다. */
	query: string; move: (search: `?${string}`) => void;
	/** 화면에 머문 채 다른 주소로 옮긴 뒤마다 부를 것을 건다. */
	afterNavigate: (callback: () => void) => void;
	/** 실험의 장면을 앞에, 라이브에만 있는 장면을 뒤에 둔다. */
	scenes: () => readonly SceneMeta[];
	names: EditorNames; openEvents: OpenEvents;
};
export type Which = 'now' | 'next';
type Looks = Record<string, number | 'same' | 'unknown'>;
/** 받지 못한 장면이 잇달아 새로 빌드돼도 끝없이 다시 열지 않는다. */
const REOPENS = 5;

export function createReviewView({ name, base, query, move, afterNavigate, scenes, names, openEvents }: ReviewInput) {
	const start = readPlace(query);
	/** 마지막으로 주소에 적은 자리다. */
	let written: ReturnType<typeof placeSearch> | undefined;
	let review = $state.raw(started);
	let book = $state.raw<NotesState>({ notes: [], drafts: {}, unsure: [] });
	let deckId = $state(start.deck);
	let segment = $state(start.segment);
	/** null이면 구간을 처음 여는 자리다. */
	let stop = $state(start.segment ? start.stop : null);
	let opened = $state.raw<Record<string, DeckPictures | null>>({});
	let looks = $state.raw<Record<string, Looks>>({});
	let foldedIds = $state.raw<Record<string, string[]>>({});
	let settings = $state.raw<Record<string, ChangedValue[]>>({});
	let sent = $state('');
	/** 덱을 다시 열 때마다 늘린다. */
	let reopening = $state(0);
	let session: ReturnType<typeof createReview> | undefined;
	let notes: ReturnType<typeof createNotes> | undefined;
	const pictures = createPictures();
	/** 덱마다 새 세대를 얻지 못한 채 잇달아 다시 연 수와, 두 쪽을 마지막으로 연 세대다. */
	let reopened: Record<string, number> = {};
	const drawnBy: Record<string, string> = {};

	const decks = $derived(review.changes?.decks ?? []);
	const deck = $derived(decks.find(({ id }) => id === deckId) ?? decks[0]);
	const all = $derived(deck?.segments ?? []);
	/** 새 장면을 짓기 전의 그림은 견줘도 뜻이 없다. 다 지을 때까지 견주지도 접지도 않는다. */
	const doubtful = $derived(review.changes && !building(review.changes) ? all.filter(quiet) : []);
	const seenLooks = $derived(looks[deck?.id ?? ''] ?? {});
	const looked = $derived(doubtful.filter(({ id }) => id in seenLooks).length);
	const folded = $derived(doubtful.filter(({ id }) => foldedIds[deck?.id ?? '']?.includes(id)));
	const seen = $derived(all.filter((item) => !folded.includes(item)));
	const rows = $derived([...seen, ...folded]);
	/** 복제한 덱끼리는 구간의 이름이 같다. 고른 덱이 목록에서 빠졌으면 다른 덱의 같은 이름을 고른 것으로 보지 않는다. */
	const chosen = $derived(!deckId || deck?.id === deckId ? all.find(({ id }) => id === segment) : undefined);
	// 아직 손대지 않았으면 견줘도 접히지 않는 구간을 보인다. 장면 코드만 바뀐 덱이면 다 견준 뒤 처음 다른 구간으로 간다.
	const row = $derived(chosen ?? all.find((item) => !quiet(item)) ?? seen[0] ?? all[0]);
	const at = $derived(row ? rows.indexOf(row) : -1);
	const most = $derived(Math.max(row?.now?.count ?? 1, row?.next?.count ?? 1));
	const shown = $derived(Math.min((chosen && stop) ?? (row ? opening(row) : 0), most - 1));
	const values = $derived(row ? changedValues(row, scenes(), names) : []);
	const listed = ({ deck, segment }: Pick<Draft, 'deck' | 'segment'>) =>
		decks.some(({ id, segments }) => id === deck && segments.some((item) => item.id === segment));
	const drafts = $derived(Object.values(book.drafts).filter(({ text }) => text.trim()));
	const strays = $derived({ notes: book.notes.filter((note) => !listed(note)), drafts: drafts.filter((draft) => !listed(draft)) });
	const blocks = $derived(review.changes?.blocks ?? []);

	const metaOf = (id: string) => scenes().find((scene) => scene.id === id);
	const best = ({ now, next }: SegmentChange) => next ?? now;
	const sideKey = (id: string, which: Which) => id + '/' + which;
	const sideOf = (which: Which) => opened[sideKey(deck?.id ?? '', which)];
	const titleOf = (item: SegmentChange) => {
		const side = best(item);
		return side ? names.title(side.segment, metaOf(side.segment.scene)) : item.id;
	};
	const numberOf = (item: SegmentChange) => best(item)?.number ?? 0;
	/** 아직 덱을 여는 중이면 undefined, 그릴 수 없으면 null이다. */
	function address(item: SegmentChange, which: Which, stop: number): string | null | undefined {
		const [side, pictures] = [item[which], sideOf(which)];
		if (!side || pictures === null) return null;
		return pictures?.address(side, stop);
	}

	onMount(() => {
		notes = createNotes(name, tabStorage(), (state) => { book = state; });
		session = createReview({
			name, base, openEvents, lost: doubted(book), publish(state) {
				if (state.changes !== review.changes) stay();
				// 요청한 읽기로 받은 새 목록이면 앞 목록의 그림과 견준 결과를 쓰지 않는다.
				if (state.shown !== review.shown) [opened, looks, foldedIds, settings, reopened] = [{}, {}, {}, {}, {}];
				else if (state.changes && review.changes) redraw(state.changes.built, review.changes.built);
				if (state.landed && !review.landed) notes?.clear();
				review = state;
			}
		});
		session.start();
		return () => {
			notes?.close();
			session?.dispose();
			pictures.dispose();
		};
	});

	/** 새 목록을 받아도 보던 덱과 구간에 머문다. 견준 뒤에 접힐 수 있는 구간은 고른 때만 붙든다. */
	function stay() {
		if (!deck) return;
		const kept = chosen ? stop : null;
		[deckId, segment, stop] = [deck.id, row && (chosen || !quiet(row)) ? row.id : '', kept];
	}

	/** 막힌 목록을 보는 동안 장면이 새로 빌드됐다. 앞 세대로 연 덱을 다시 열고, 그 그림으로 견준 결과를 버린다. */
	function redraw(built: ChangesJson['built'], before: ChangesJson['built']) {
		if (built.now === before.now && built.next === before.next) return;
		opened = Object.fromEntries(Object.entries(opened).filter(([key, pictures]) => pictures?.generation === (key.endsWith('/now') ? built.now : built.next)));
		[looks, foldedIds, reopened] = [{}, {}, {}];
		reopening += 1;
	}

	$effect(() => {
		const target = deck;
		if (!target || !review.shown) return;
		const abort = new AbortController();
		const open = (which: Which) => {
			const key = sideKey(target.id, which);
			if (!target.canvas[which] || untrack(() => key in opened)) return;
			void openDeckPictures({ base, workspace: which === 'now' ? null : name, deck: target.id, signal: abort.signal }).then((found) => {
				if (abort.signal.aborted) return;
				if (found && drawnBy[key] !== found.generation) [drawnBy[key], reopened[target.id]] = [found.generation, 0];
				opened = { ...opened, [key]: found };
			});
		};
		void reopening;
		open('now');
		open('next');
		return () => abort.abort();
	});

	$effect(() => {
		const target = deck;
		if (!target?.settings.length || !review.shown || untrack(() => target.id in settings)) return;
		const abort = new AbortController();
		void loadDeckSettings({ base, workspace: name, deck: target.id, settings: target.settings, names, signal: abort.signal }).then((found) => {
			if (!abort.signal.aborted) settings = { ...settings, [target.id]: found };
		});
		return () => abort.abort();
	});

	// 장면 코드만 바뀐 구간을 차례로 견준다. 모두 견준 뒤에 한꺼번에 접어 목록이 여러 번 밀리지 않게 한다.
	$effect(() => {
		const [target, list, now, next] = [deck, doubtful, sideOf('now'), sideOf('next')];
		if (!target || !list.length || now === undefined || next === undefined) return;
		const abort = new AbortController();
		untrack(() => void compare(target.id, list, now, next, abort.signal));
		return () => abort.abort();
	});
	async function compare(id: string, list: SegmentChange[], now: DeckPictures | null, next: DeckPictures | null, signal: AbortSignal) {
		for (const item of list) {
			if (looks[id]?.[item.id] !== undefined) continue;
			const { now: a, next: b } = item;
			const found = now && next && a && b
				? await firstDifference(Math.min(a.count, b.count), (stop) => alike(now.address(a, stop), next.address(b, stop), signal)) : 'unknown';
			if (signal.aborted) return;
			looks = { ...looks, [id]: { ...looks[id], [item.id]: found } };
		}
		foldedIds = { ...foldedIds, [id]: list.filter((item) => looks[id]?.[item.id] === 'same').map((item) => item.id) };
	}
	async function alike(a: string | null, b: string | null, signal: AbortSignal): Promise<boolean | null> {
		if (!a || !b) return null;
		const [one, two] = await Promise.all([received(a, signal), received(b, signal)]);
		return one && two && !signal.aborted ? samePicture(one.blob, two.blob).catch(() => null) : null;
	}
	function received(url: string, signal: AbortSignal) {
		const { promise, resolve } = Promise.withResolvers<Picture | null>();
		const release = pictures.want(url, 3, (result) => {
			if (result === 'changed') reopen();
			resolve(typeof result === 'string' ? null : result);
		});
		signal.addEventListener('abort', () => resolve(null), { once: true });
		return promise.finally(release);
	}

	/**
	 * 견준 뒤에 장면이 새로 빌드됐거나 덱을 열지 못했다. 접어 둔 것은 다시 견줄 때까지 그대로 둔다. 잇달아 다시 열어도 새 세대를 얻지
	 * 못했으면 거짓이고, 그때는 사용자가 다시 시도한다.
	 */
	function reopen(again = false): boolean {
		if (!deck) return false;
		const count = again ? 0 : (reopened[deck.id] ?? 0) + 1;
		if (count > REOPENS) return false;
		reopened[deck.id] = count;
		const keys = [sideKey(deck.id, 'now'), sideKey(deck.id, 'next')];
		opened = Object.fromEntries(Object.entries(opened).filter(([key]) => !keys.includes(key)));
		looks = { ...looks, [deck.id]: {} };
		reopening += 1;
		return true;
	}

	// 다음 멈춤점과 앞뒤 구간의 첫 그림을 먼저 받아 둔다.
	$effect(() => {
		const near = [row && [row, shown + 1] as const, ...[at + 1, at - 1].map((index) => rows[index] && [rows[index], opening(rows[index])] as const)];
		const urls = near.flatMap((spot) => spot ? [address(spot[0], 'now', spot[1]), address(spot[0], 'next', spot[1])] : []);
		const releases = untrack(() => urls.flatMap((url) => url ? [pictures.want(url, 1, () => {})] : []));
		return () => { for (const release of releases) release(); };
	});
	/** 견줘서 다른 멈춤점을 알면 그 자리에서 연다. */
	function opening({ id }: SegmentChange) {
		const found = seenLooks[id];
		return typeof found === 'number' ? found : 0;
	}

	/** 넘기거나 쓰기 시작한 구간은 접히더라도 그대로 보인다. */
	function keep() {
		if (deck && row && (!chosen || stop === null)) [deckId, segment, stop] = [deck.id, row.id, shown];
	}
	function locate(place: Place) {
		written = placeSearch(place);
		move(written);
	}
	// 이 화면을 여는 링크를 이 화면에서 누르면 화면은 그대로이고 주소의 자리만 지워진다.
	afterNavigate(() => { if (written) move(written); });
	const remember = () => { if (deck) locate({ deck: deck.id, segment: row?.id ?? '', stop: shown }); };
	function choose(id: string) {
		const item = all.find((entry) => entry.id === id);
		if (!deck || !item) return;
		[deckId, segment, stop] = [deck.id, id, opening(item)];
		remember();
	}
	const here = $derived(deck && row ? { deck: deck.id, segment: row.id, number: numberOf(row), title: titleOf(row), stop: shown } : null);

	return {
		names, pictures,
		get review() { return review; },
		/** 관리 창에서 해결한 뒤에만 목록을 새로 연다. 선택과 쓰던 글은 그대로 둔다. */
		back(tag: string) {
			if (review.reading || review.doing || review.landed) return;
			if (review.stale || review.failure || review.changes?.tag !== tag) void session?.refresh();
		},
		get decks() { return decks; },
		get deck(): DeckChange | undefined { return deck; },
		get seen() { return seen; },
		get folded() { return folded; },
		get row(): SegmentChange | undefined { return row; },
		get position() { return { first: at <= 0, last: at === rows.length - 1 }; },
		get looks() { return seenLooks; },
		get summary() { return { total: all.length, folded: folded.length, looked, doubtful: doubtful.length, settings: deck?.settings.length ?? 0 }; },
		get settings() { return settings[deck?.id ?? '']; },
		get values() { return values; },
		get stop() { return shown; },
		get stops() { return most; },
		get notes() { return book.notes; },
		/** 지금 목록에 없는 구간에 적은 글이다. 남기지 않고 쓰던 글도 여기서 보고 지운다. */
		get strays() { return strays; },
		/** 보내지 않은 글의 수다. 남기지 않고 쓰다 만 글도 센다. */
		get pending() { return book.notes.length + drafts.length; },
		get full() { return book.notes.length >= MOST; },
		get draft() { return deck && row ? book.drafts[placeKey(deck.id, row.id)]?.text ?? '' : ''; },
		get sent() { return sent; },
		/** 읽기 전용이면 글을 보낼 곳이 없다. */
		get returnable() { return !!book.notes.length && !review.doing && !blocks.some(({ code }) => code === 'readonly'); },
		get approvable() {
			const { changes, stale, doing, reading } = review;
			return !!changes && approvable(changes) && !stale && !doing && !reading && !!(changes.decks.length || changes.outside.length);
		},
		titleOf, numberOf, address, choose,
		notesOf: (id: string) => book.notes.filter((note) => note.deck === deck?.id && note.segment === id),
		chooseDeck(id: string) {
			[deckId, segment, stop] = [id, '', null];
			locate({ deck: id, segment: '', stop: 0 });
		},
		step(by: number) {
			const next = rows[at + by];
			if (next) choose(next.id);
		},
		turn(by: number) {
			const next = shown + by;
			if (next < 0 || next >= most) return;
			keep();
			stop = next;
			remember();
		},
		keep, reopen,
		refresh: () => session?.refresh(),
		land: () => session?.land(),
		async giveBack() {
			const sending = book.notes;
			if (!sending.length || review.doing || review.landed) return;
			notes?.sending(sending);
			const result = await session?.giveBack(sending);
			if (result?.sent) {
				sent = returnedText(name, sending);
				notes?.sent(sending);
			} else if (!result?.unsure) notes?.refused(result?.gone ?? []);
		},
		closeSent() { sent = ''; },
		write(text: string) {
			keep();
			if (deck && row) notes?.write({ deck: deck.id, segment: row.id, number: numberOf(row), title: titleOf(row) }, text);
		},
		/** 남기지 않고 쓰던 글을 지운다. */
		erase(draft: Draft) { notes?.write(draft, ''); },
		/** 멈춤점은 실험에 있는 것을 가리키고, 실험에 없으면 라이브의 것을 가리킨다. */
		leave() {
			if (!here || !row) return;
			const beatOf = (side: ChangeSide | null) => side?.segment.beats[shown - 1]?.at;
			notes?.add({ ...here, beat: beatOf(row.next) ?? beatOf(row.now) ?? null }, this.draft);
		},
		remove(note: NotesState['notes'][number]) { notes?.remove(note); },
		ask: () => askText(name, { blocks: blocks.map(({ message }) => message), notes: book.notes satisfies AskNote[], here })
	};
}
export type ReviewView = ReturnType<typeof createReviewView>;
