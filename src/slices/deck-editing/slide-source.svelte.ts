/** 모든 덱의 슬라이드 목록을 받아 두고, 덱이나 세대가 바뀌면 다시 받는다. 슬라이드 화면과 편집기의 「슬라이드 추가」가 함께 쓴다. */
import { createListSubscription } from '$hub-ui/parts/list-subscription.ts';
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
/** 같은 공간의 목록과 알림만 함께 읽는다. 감시가 끝난 작업 공간은 다시 열지 않는다. */
type Source = {
	workspace?: string;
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
	let generation: string | null = null;
	let recheck: ReturnType<typeof setTimeout> | undefined;

	// 첫 빌드가 끝나야 답이 오므로 시간을 정하지 않는다. 받는 중에는 앞 세대로 돌아오는 빌드도 놓치지 않는다.
	const listing = createListSubscription(async (signal) => {
		generation = null;
		const { list: url } = read();
		const at = ++asked;
		const got = await fetch(url, { cache: 'no-store', signal }).then(async (response) => {
			const list = response.ok ? readSlideList(await response.json()) : null;
			return list && { list, revision: response.headers.get('X-Hub-Event-Revision') };
		}).catch(() => null);
		if (signal.aborted) return null;
		if (got && at > (kept.get(url)?.at ?? 0)) kept.set(url, { list: got.list, at });
		generation = kept.get(url)?.list.generation ?? null;
		failed = !got;
		return got?.revision ?? null;
	});

	async function check(url: string, signal: AbortSignal) {
		const now = await fetch(url, { cache: 'no-store', signal }).then(async (response) => response.ok ? readAccess(await response.json()) : null).catch(() => null);
		if (signal.aborted) return;
		access = now;
		clearTimeout(recheck);
		if (now?.held) recheck = setTimeout(() => void check(url, signal), RECHECK_MS);
	}

	/** 목록과 권한을 받고 알림을 듣는다. 돌려준 함수로 그만둔다 */
	function follow() {
		const { workspace, events, access: permit, openEvents } = read();
		const over = new AbortController();
		const refresh = () => { if (permit !== undefined) void check(permit, over.signal); };
		const stop = listing.follow({
			open: () => openEvents(events),
			retryClosed: workspace === undefined,
			ended: (value) => { ended = value; },
			restored: refresh,
			changes: {
				decks: (data) => { if (decksChanged(data)) void listing.load(); },
				build: (data) => {
					const built = builtGeneration(data);
					if (built === null) generation = null;
					else if (failed || built !== generation) void listing.load();
				},
				library: refresh
			}
		});
		refresh();
		return () => {
			stop();
			over.abort();
			clearTimeout(recheck);
		};
	}

	return {
		/** 아직 한 번도 받지 못했으면 null이다 */
		get list(): SlideListJson | null { return kept.get(read().list)?.list ?? null; },
		get failed() { return failed; },
		get ended() { return ended; },
		get access() { return access; },
		load: listing.load, follow
	};
}
