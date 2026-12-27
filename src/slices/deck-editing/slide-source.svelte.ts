/** 모든 덱의 슬라이드 목록을 받아 두고, 덱이나 세대가 바뀌면 다시 받는다. 슬라이드 화면과 편집기의 「슬라이드 추가」가 함께 쓴다. */
import { SvelteMap } from 'svelte/reactivity';
import { builtGeneration, decksChanged, readAccess, readSlideList, type SlideListJson } from './slide-list.wire.ts';

/**
 * 주소마다 마지막으로 받은 목록. 화면을 떠났다 돌아오면 이것부터 그린다. 서버에서는 받지 않아 늘 비어 있다. at은 그 목록을 청한
 * 차례이고, 다른 화면이 먼저 청한 답이 늦게 와도 새 목록을 덮지 않게 한다
 */
const kept = new SvelteMap<string, { list: SlideListJson; at: number }>();
let asked = 0;
/** 바깥 변경 때문에 잠긴 동안 권한을 다시 묻는 간격. 작업 공간에는 풀린 때를 알리는 신호가 없다 */
const RECHECK_MS = 5000;

/** 같은 주소의 알림을 다른 부품과 나눠 듣는다 */
export type OpenEvents = (url: string) => EventTarget & { readonly readyState: number; close(): void };
/** EventSource.CLOSED. 감시가 멈춘 작업 공간의 알림은 204로 끝나고 다시 붙지 않는다 */
const CLOSED = 2;
type Source = {
	/** /slides.json 의 주소 */
	list: string;
	/** 빌드와 덱의 알림(SSE) 주소 */
	events: string;
	/** 쓰기 권한의 주소. 이미 아는 화면은 주지 않는다 */
	access?: string;
	openEvents: OpenEvents;
};

/** 화면에 떠 있는 동안 follow를 켜 둔다. 받지 못하면 앞 목록을 남기고 failed가, 알림이 끝나 더 따라가지 못하면 ended가 참이 된다 */
export function createSlideSource(read: () => Source) {
	let failed = $state(false);
	let ended = $state(false);
	let access = $state.raw<{ writable: boolean; held: boolean } | null>(null);
	let turn: AbortController | undefined;
	let recheck: ReturnType<typeof setTimeout> | undefined;

	/** 겹치면 마지막에 시작한 것만 쓴다. 첫 빌드가 끝나야 답이 오므로 시간을 정하지 않는다 */
	async function load(): Promise<void> {
		turn?.abort();
		const { signal } = turn = new AbortController();
		const { list: url } = read();
		const at = ++asked;
		const got = await fetch(url, { cache: 'no-store', signal })
			.then(async (response) => response.ok ? readSlideList(await response.json()) : null).catch(() => null);
		if (signal.aborted) return;
		if (got && at > (kept.get(url)?.at ?? 0)) kept.set(url, { list: got, at });
		failed = !got;
	}

	async function check(url: string, signal: AbortSignal) {
		const now = await fetch(url, { cache: 'no-store', signal }).then(async (response) => response.ok ? readAccess(await response.json()) : null).catch(() => null);
		if (signal.aborted) return;
		access = now;
		clearTimeout(recheck);
		if (now?.held) recheck = setTimeout(() => void check(url, signal), RECHECK_MS);
	}

	/** 목록과 권한을 받고 알림을 듣는다. 돌려준 함수로 그만둔다 */
	function follow() {
		const { list, events: url, access: permit, openEvents } = read();
		const over = new AbortController();
		const { signal } = over;
		const events = openEvents(url);
		const on = (type: string, run: (data: string) => void) =>
			events.addEventListener(type, (event) => run(event instanceof MessageEvent ? String(event.data) : ''), { signal });
		const refresh = () => { if (permit !== undefined) void check(permit, signal); };
		let broken = false;
		on('decks', (data) => { if (decksChanged(data)) void load(); });
		on('build', (data) => {
			const built = builtGeneration(data);
			if (built !== null && built !== kept.get(list)?.list.generation) void load();
		});
		on('library', refresh);
		on('error', () => {
			broken = true;
			ended = events.readyState === CLOSED;
		});
		// 끊긴 동안의 알림은 다시 오지 않는다
		on('open', () => {
			if (broken) { void load(); refresh(); }
			broken = false;
		});
		void load();
		refresh();
		return () => {
			over.abort();
			turn?.abort();
			clearTimeout(recheck);
			events.close();
		};
	}

	return {
		/** 아직 한 번도 받지 못했으면 null이다 */
		get list(): SlideListJson | null { return kept.get(read().list)?.list ?? null; },
		get failed() { return failed; },
		get ended() { return ended; },
		get access() { return access; },
		load, follow
	};
}
