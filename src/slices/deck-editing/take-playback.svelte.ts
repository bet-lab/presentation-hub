/** 고르기 화면에서 지금 보이는 슬라이드와 단계와 버전. 덱은 고치지 않는다. 컴포넌트를 만들 때 부른다. */
import { untrack } from 'svelte';
import type { EditorView } from './editor.client.ts';
import { segmentRows } from './segment-list.client.ts';
import { beyond, createFilms, placeOf, type Film } from './take-film.client.ts';
import { usedTake } from './take-view.client.ts';

/** 저절로 넘길 때 한 단계에 머무는 시간(ms) */
const REST = 900;

type Port = {
	view(): Pick<EditorView, 'deck' | 'generation'> | null;
	/** 주소가 가리키는 구간 */
	at(): string | null;
	/** 버전을 겹쳐 놓고 하나만 크게 본다. 아니면 나란히 놓는다 */
	big(): boolean;
	/** 화면 가득 볼 때 앞뒤 슬라이드로 넘어갔다 */
	passed(): void;
};

export function createTakePlayback(port: Port) {
	const makeFilms = createFilms();
	/** 화면 가득 보고 있다. 이때는 버전이 없는 슬라이드도 지난다 */
	let full = $state(false);
	/** 화면 가득 보다가 넘어간 슬라이드. 보기를 끝낸 뒤에는 주소가 따라올 때까지 남는다 */
	let passing = $state<string | null>(null);
	/** 이 슬라이드의 단계. 0은 도착이고, 음수는 앞 슬라이드, last보다 크면 뒤 슬라이드다 */
	let step = $state(0);
	let playing = $state(false);
	/** 쓰지 않고 보기만 하는 버전. null이면 쓰는 버전을 본다 */
	let looking = $state<string | null>(null);
	/** 플레이어마다 다 그린 덱과 자리. 아직 그리지 못했으면 없다 */
	const arrived = $state<Record<string, { reel: number; at: number } | undefined>>({});
	const drawnAt = (film: Film) => arrived[film.key]?.reel === film.reel ? arrived[film.key]?.at : undefined;

	const deck = $derived(port.view()?.deck);
	const generation = $derived(port.view()?.generation);
	const every = $derived(deck && generation ? segmentRows({ deck, generation }).rows : []);
	const rows = $derived(every.filter(({ segment }) => segment.takes));
	/** 그 구간에 버전이 없으면 그 뒤의, 뒤에도 없으면 마지막 버전 있는 슬라이드다 */
	const near = (id: string | null) => {
		const index = every.findIndex((row) => row.id === id);
		return rows.find((row) => row.index >= index) ?? rows.at(-1) ?? null;
	};
	const held = $derived(every.find(({ id }) => id === passing));
	const row = $derived((full && held) || near(held?.id ?? port.at()));
	const segment = $derived(row?.segment ?? null);
	const used = $derived(usedTake(segment)?.id ?? '');
	const films = $derived(deck && generation && segment ? makeFilms({ deck, generation }, segment) : []);
	const last = $derived(Math.max(0, ...films.map(({ beats }) => beats)));
	const wanted = $derived(films.find(({ id, deck }) => id === looking && deck) ?? films.find(({ id }) => id === used));
	const big = $derived(full || port.big());
	const seen = $derived(big ? films.filter((film) => film === wanted) : films.filter((film) => film.deck));
	const settled = $derived(seen.length > 0 && seen.every((film) => drawnAt(film) === placeOf(film, step, last)));
	const may = (by: 1 | -1) => big ? !!wanted && beyond(wanted, step, last, by) : by === 1 ? step < last : step > 0;

	/** 크게 볼 때 보이는 것. 고른 버전을 다 그릴 때까지 앞에 보이던 것을 둔다 */
	let showing = $state(0);
	$effect.pre(() => {
		if (wanted && (drawnAt(wanted) !== undefined || !films.some(({ reel }) => reel === showing))) showing = wanted.reel;
	});

	$effect.pre(() => {
		port.at();
		untrack(() => { if (!full) passing = null; });
	});

	// 다 펼쳐진 모습부터 보인다. 목록과 줄의 그림이 그 모습이다.
	let before: { id: string | null; last: number } = { id: null, last: 0 };
	$effect.pre(() => {
		const now = { id: segment?.id ?? null, last };
		const { id, last: end } = before;
		before = now;
		untrack(() => {
			if (now.id === id) {
				// 단계가 가장 많던 버전을 지우거나 되살리면 마지막 단계에서 센 거리를 지킨다.
				step = step >= end ? now.last + step - end : Math.min(step, now.last);
			} else if (!full || now.id !== passing) {
				looking = null;
				playing = false;
				step = now.last;
			}
		});
	});

	/** 화면 가득 볼 때 앞뒤 슬라이드로 나간 자리를 그 슬라이드의 자리로 바꾼다. 보던 버전과 짝인 버전이 있으면 그것을 이어서 본다 */
	function pass() {
		const next = row && (step < 0 ? every[row.index - 1] : step > last ? every[row.index + 1] : null);
		if (!full || !next) return;
		const back = step < 0;
		// 고른 버전을 다 그리기 전에 넘겨도 고른 것을 잇는다.
		const chosen = wanted?.reel;
		passing = next.id;
		const same = films.find(({ reel }) => reel === chosen);
		looking = same && same.id !== used ? same.id : null;
		step = back ? wanted?.beats ?? 0 : 0;
		port.passed();
	}
	/** 넘기는 움직임이 도는 동안에도 화면에는 이미 다음 것이 보인다. 그때 누른 키는 그 슬라이드의 것이므로 먼저 옮겨 간다 */
	function land() {
		if (step < 0 || step > last) pass();
	}
	// 넘기는 움직임이 끝난 뒤에 바꿔 끊지 않는다. 그 전에 키를 누르면 land가 먼저 바꾼다.
	$effect(() => {
		if (full && settled && (step < 0 || step > last)) untrack(pass);
	});

	$effect(() => {
		if (!playing || !settled) return;
		if (step >= last) {
			playing = false;
			return;
		}
		const timer = setTimeout(() => { step++; }, REST);
		return () => clearTimeout(timer);
	});

	return {
		get full() { return full; },
		get big() { return big; },
		get rows() { return rows; },
		get row() { return row; },
		near,
		get used() { return used; },
		get films(): Film[] { return films; },
		/** 크게 볼 때 고른 버전 */
		get wanted() { return wanted; },
		get showing() { return showing; },
		get step() { return step; },
		get last() { return last; },
		get playing() { return playing; },
		get canBack() { return may(-1); },
		get canNext() { return may(1); },
		placeOf: (film: Film) => placeOf(film, step, last),
		/** 플레이어가 그 덱의 자리를 다 그렸다. 플레이어가 없어졌으면 at이 없다 */
		arrive({ key, reel }: Film, at?: number) { arrived[key] = at === undefined ? undefined : { reel, at }; },
		move(by: 1 | -1) {
			land();
			playing = false;
			if (may(by)) step += by;
		},
		seek(to: number) {
			playing = false;
			step = to;
		},
		/** 앞 슬라이드의 마지막 모습에서 시작해 이 슬라이드로 들어오는 것부터 보인다. 첫 슬라이드면 도착부터다 */
		play() {
			if (playing) {
				playing = false;
				return;
			}
			if (step < 0 || step >= last) step = seen.some(({ first }) => first > 0) ? -1 : 0;
			playing = true;
		},
		/** 그 버전을 본다. null이면 쓰는 버전으로 돌아온다 */
		look(id: string | null) { looking = id; },
		land,
		/** 다음이나 앞 버전을 본다. 그릴 수 없는 버전은 건너뛴다 */
		flip(by: 1 | -1) {
			land();
			const ready = films.filter((film) => film.deck);
			const at = ready.findIndex((film) => film === wanted);
			if (ready.length > 1) looking = ready[(at + by + ready.length) % ready.length].id;
		},
		enter() {
			passing = row?.id ?? null;
			if (step < 0 || step > last) step = 0;
			full = true;
		},
		/** 화면 가득 보기를 끝내고 머물 슬라이드를 준다. 버전이 없는 슬라이드를 보고 있었으면 가까운 것이다 */
		leave() {
			land();
			// 방금 옮겨 온 슬라이드를 새로 연 것으로 보고 다 펼치지 않는다.
			before = { id: segment?.id ?? null, last };
			passing = near(row?.id ?? null)?.id ?? null;
			full = false;
			step = Math.min(Math.max(step, 0), last);
			return passing;
		}
	};
}

export type TakePlayback = ReturnType<typeof createTakePlayback>;
