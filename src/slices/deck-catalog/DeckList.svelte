<!--
	덱 목록 화면(/decks/). 새 덱과 복제본을 만들고 덱을 지우며 편집 화면으로 연결한다. 허브 틀의 본문 자리(<main>)에 조작부 줄과 목록을 그린다. 페이지 제목은 틀의 머리줄이 그린다.
	목록은 브라우저가 listUrl 에서 받는다. 300ms 안에 받으면 뼈대를 띄우지 않고, 넘으면 지금 꼴의 뼈대를 띄운다. 받지 못하면 앞 목록을
	남긴 채 실패 알림을 띄우고, 앞 목록이 없으면 알림 대신 목록 자리에 실패와 다시 불러오기를 둔다. 겹친 받기는 마지막에 시작한 것의
	결과만 쓴다. 다른 화면에 다녀오면 떠나기 전의 목록을 먼저 그리고 조용히 새로 받아, 보던 자리로 돌아온다.
	목록의 꼴(?view=)과 거르개의 글(?q=), 표의 차례(?sort=)는 주소의 보기 상태이고 화면이 따로 들고 있지 않는다. load 가 읽지 않아 얕게
	바꾼다. 다른 화면에 다녀오면 떠나기 전의 것을 주소에 되돌린다(kept-view.svelte.ts). 카드는 늘 최근에 고친 차례다. 차례를 바꾸고
	알아볼 머리가 카드에는 없기 때문이다.
	빌드 알림(eventsUrl)을 구독해 화면이 아는 세대(generation)와 다른 세대가 오면, 목록을 다시 받고 레이아웃을 다시 읽는다(틀의
	테마 오류와 팔레트의 장면, generation 이 함께 새로워진다). 목록이 이미 있으면 뼈대 없이 조용히 받고, 첫 목록을 받는 도중이면 첫
	받기처럼 늦을 때 뼈대를 띄운다. 화면을 떠나면 제 실패 알림을 걷는다. 탭 하나의 알림 연결은 이것 하나다.
	알림 구독이 다시 붙지 않고 끝나면(감시가 멈춘 작업 공간은 204 로 답한다) 화면이 더 따라오지 않는다는 알림과 다시 읽기를 띄운다.
	decks 알림은 세대와 별개로 목록만 다시 받는다. 작업 공간은 첫 알림부터 변경이며 재접속 때도 목록을 갱신한다.
	카드 격자에서만 보이는 덱의 첫 정지 자리 그림을 청한다.
-->
<script lang="ts">
	import { onDestroy, tick, untrack, type ComponentProps } from 'svelte';
	import { beforeNavigate, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import CreateDeck from './CreateDeck.svelte';
	import { deckAccess } from './create-deck.client.ts';
	import { copiedTitle } from './deck-id.client.ts';
	import { copyDeckReference, deckReference } from './deck-reference.svelte.ts';
	import { attachList, isHidden, removeDeck, restoreRemoved, settleOnLoad } from './deck-removal.svelte.ts';
	import type { DeckCreation, DeckRemoval, DeckRenaming } from './ports.ts';
	import { navigating } from '$app/state';
	import { clearFailure, showFailure } from '$hub-ui/parts/failure-toast.ts';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import LoadFailure from '$hub-ui/parts/LoadFailure.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { stuckBottom } from './card-sight.client.ts';
	import ExportDeck from './ExportDeck.svelte';
	import RemovedDecks from './RemovedDecks.svelte';
	import { loadRemovedDecks } from './removed-decks.client.ts';
	import RenameDeck from './RenameDeck.svelte';
	import StartDeck from './StartDeck.svelte';
	import DeckGrid from './DeckGrid.svelte';
	import DeckSkeleton from './DeckSkeleton.svelte';
	import DeckTable from './DeckTable.svelte';
	import DeckToolbar from './DeckToolbar.svelte';
	import KeepDialog from './KeepDialog.svelte';
	import { loadFinals } from './final-requests.client.ts';
	import { keepView } from './kept-view.svelte.ts';
	import { EVENTS_ENDED, watchEventsEnd } from './events-end.client.ts';
	import { loadDeckList, revealWhenSlow } from './list-load.client.ts';
	import { nextPictureTurn, recallList, rememberList } from './list-memory.client.ts';
	import { createListSync, createRevisionSync } from './list-sync.client.ts';
	import { createLoadTurns } from './load-turns.client.ts';
	import { listedThemes, loadThemes, themeName } from './theme-names.svelte.ts';
	import { DeckQuery, DeckSort, FORM_VIEW, ListForm, NEW_VIEW, QUERY_VIEW, SORT_VIEW } from './list-view.values.ts';
	import { countText, filterList, readBuildGeneration, readDeckRevision, sortList, withoutHidden, type DeckListJson, type DeckView } from './list.wire.ts';

	let {
		listUrl,
		eventsUrl,
		themesUrl,
		removedUrl,
		creation,
		removal,
		renaming,
		presentUrl,
		fileUrls,
		firstThumbnail,
		view: address,
		rememberedForm,
		firstSkeleton = false,
		writeStopped = null,
		onWriteReconnect,
		generation
	}: {
		/** 덱 목록 JSON 의 주소 */
		listUrl: string;
		/** 빌드 알림(SSE)의 주소. 바뀌면 앞 구독을 닫고 새로 연다 */
		eventsUrl: string;
		/** 테마 목록 JSON 의 주소. 덱의 테마를 부를 이름을 읽는다 */
		themesUrl: string;
		/** 지운 덱의 목록 주소 */
		removedUrl: string;
		/** 작업 공간의 이름이 없으면 라이브다. 라이브만 접속할 때 decks 인사를 보내고 목록에 판을 싣는다. */
		creation: DeckCreation;
		removal: DeckRemoval;
		/** 라이브에만 있다 */
		renaming?: DeckRenaming;
		/** 덱의 발표 주소 */
		presentUrl: (id: string) => string;
		/** 덱을 파일로 내보내는 주소 */
		fileUrls: ComponentProps<typeof ExportDeck>['urls'];
		/** 작업 공간 접두사가 붙은 첫 자리 그림 주소 */
		firstThumbnail: (id: string) => string;
		/** 주소의 보기 상태. 목록의 꼴을 FORM_VIEW, 거르개의 글을 QUERY_VIEW, 표의 차례를 SORT_VIEW 이름으로 읽고 바꾼다 */
		view: DeckView;
		/** 페이지를 받을 때 쿠키에 있던 꼴. 주소에 꼴이 없으면 이것으로 그린다 */
		rememberedForm: string | undefined;
		/** 첫 문서에서 이미 보이던 뼈대는 목록이 도착할 때까지 유지한다. */
		firstSkeleton?: boolean;
		/** 허브 틀이 아는 라이브의 쓰기 중지. 아직 모르거나 작업 공간이면 null이다 */
		writeStopped?: boolean | null;
		/** 라이브 구독이 재접속하면 허브 틀의 중지 상태부터 확인한다. */
		onWriteReconnect?: () => Promise<void>;
		/** 페이지를 그릴 때의 세대 id. 레이아웃을 다시 읽으면 새 값이 된다 */
		generation: string | null;
	} = $props();

	const AUTHORING_GUIDE = 'https://github.com/bet-lab/presentation-hub/blob/main/skills/authoring-decks/SKILL.md';
	/** 진행 중인 저장이 끝나야 답이 온다. 삭제와 되돌리기를 기다리는 시간과 같다 */
	const RECORD_MS = 120_000;
	const DECKS_UNREADABLE = '덱 목록을 불러오지 못했습니다.';

	const before = untrack(() => recallList(listUrl));
	let received = $state<DeckListJson | null>(before);
	/** 이 화면이 받은 목록이 있다. 떠나기 전의 목록만 보일 때는 아니다 */
	let refreshed = false;
	const workspace = untrack(() => creation.workspace);
	/** 지우는 덱을 먼저 뺀다. 개수와 거르개, 빈 목록의 안내도 그 덱을 세지 않는다. */
	const list = $derived(received && withoutHidden(received, (id) => isHidden(id, workspace)));
	const live = workspace === undefined;
	const view = untrack(() => keepView(address, listUrl, rememberedForm));
	const revisions = createRevisionSync(live ? 'live' : 'workspace');
	let dialog: CreateDeck;
	let starter: StartDeck;
	let keeper: KeepDialog;
	let exporter = $state<ExportDeck>();
	let renamer = $state<RenameDeck>();
	let removed: RemovedDecks;
	let access = $state.raw<{ writable: boolean; held: boolean } | null>();
	const writable = $derived(access?.writable === true && writeStopped !== true);
	let checking: AbortController | undefined;

	/** 권한은 원본을 읽을 수 있는 덱이 없는 곳에서도 확인한다. */
	function refreshAccess() {
		checking?.abort();
		checking = new AbortController();
		const { signal } = checking;
		const stoppedWhenAsked = untrack(() => writeStopped === true);
		const url = workspace === undefined ? resolve('/api/access') : resolve('/api/w/[name]/access', { name: workspace });
		void deckAccess(url, signal).then((result) => {
			if (!signal.aborted) access = result && { ...result, writable: result.writable && !stoppedWhenAsked && writeStopped !== true };
		});
	}

	/** 라이브의 쓰기 중지가 시작되거나 해제된 때 다시 읽는다. 화면을 열 때 이미 읽으므로 처음 안 값이 정상이면 다시 읽지 않는다. */
	let stopped = untrack(() => writeStopped ?? false);
	$effect(() => {
		if (writeStopped === null || writeStopped === stopped) return;
		stopped = writeStopped;
		if (stopped && !untrack(() => access?.writable)) return;
		untrack(refreshAccess);
	});

	/** 작업 공간의 외부 변경은 틀도 모르고 알림도 오지 않는다. 그 때문에 잠긴 동안에만, 앞의 답을 받은 뒤 5초마다 다시 확인한다. */
	$effect(() => {
		if (live || !access?.held) return;
		const recheck = () => {
			if (document.visibilityState === 'visible') refreshAccess();
			else document.addEventListener('visibilitychange', recheck, { once: true });
		};
		const timer = setTimeout(recheck, 5000);
		return () => {
			clearTimeout(timer);
			document.removeEventListener('visibilitychange', recheck);
		};
	});

	const taken = (id: string) => list !== null && [...list.decks, ...list.unreadable].some((deck) => deck.id === id);

	const duplicate = (from: string, name: string, opener: HTMLElement) => dialog.show({
		from, name, title: copiedTitle(name, (title) => list?.decks.some((deck) => deck.title === title) ?? false)
	}, opener);

	/** 카드가 사라지기 전에 이웃을 찾아 둔다. 다음 덱, 앞 덱, 새 덱 단추의 차례로 초점을 옮긴다. */
	async function remove(id: string, name: string, etag: string, menu: HTMLElement) {
		const menus = [...document.querySelectorAll<HTMLElement>('[data-deck-menu]')];
		const at = menus.indexOf(menu);
		const next = menus[at + 1] ?? menus[at - 1] ?? toolbar?.querySelector<HTMLElement>('[data-new-deck]');
		void removeDeck({ id, name, etag, workspace, ports: removal });
		await tick();
		next?.focus();
	}

	/** 누를 때마다 목록에 지금 있는 판을 보관한다. 목록이 아직 모르는 변경은 서버가 거절하고, 새 목록이 오면 그 판으로 다시 보관한다. */
	const keep = (id: string, title: string, opener: HTMLElement) => keeper.show({ id, title, tag: async () => tagOf(id) }, opener);
	function tagOf(id: string): string | { message: string } {
		const same = (deck: { id: string }) => deck.id === id;
		if (list?.unreadable.some(same)) return { message: '덱 파일을 읽을 수 없어 보관하지 않았습니다.' };
		return list?.decks.find(same)?.tag ?? { message: '덱 목록에 이 덱이 없어 보관하지 않았습니다. 다른 곳에서 삭제했는지 확인해 주세요.' };
	}

	/** 덱마다 보관한 최종본의 수. 최종본은 라이브에만 있고, 읽지 못했으면 적지 않는다 */
	let kept = $state.raw<readonly string[]>([]);
	let counting: AbortController | undefined;
	/** 마지막에 시작한 조회가 돌려줄 알림의 판 */
	let counted: Promise<string | null> | undefined;
	const finalsOf = (id: string): number => kept.filter((deck) => deck === id).length;
	async function countFinals(): Promise<void> {
		counting?.abort();
		const { signal } = (counting = new AbortController());
		const pending = loadFinals(resolve('/finals.json'), signal);
		counted = pending.then((list) => list?.revision ?? null);
		const list = await pending;
		if (!signal.aborted && list) kept = list.finals.map(({ deck }) => deck.id);
	}

	/** 구독할 때 오는 인사의 판이 마지막 조회의 판과 다르면 그 사이에 바뀐 것을 놓쳤을 수 있어 다시 센다. */
	async function recount(greeting: string): Promise<void> {
		const reading = counted;
		const revision = await reading;
		// 기다리는 사이에 시작한 조회는 구독보다 늦어 빠진 것이 없다. 화면을 떠났으면 읽지 않는다.
		if (counted === reading && !counting?.signal.aborted && greeting !== 'greeting:' + revision) await countFinals();
	}

	const requestExport = (id: string, opener: HTMLElement) => exporter?.show(id, opener);

	const rename = (id: string, name: string, etag: string, opener: HTMLElement) => renamer?.show({ id, name, etag }, opener);
	/** 카드나 줄이 새 이름으로 다시 놓인다. 화면에 이름이 보이지 않는 꼴도 있어 알림으로 적고, 그 덱의 메뉴로 초점을 옮긴다. 옛 이름으로 찾던 중이면 목록에서 빠져 찾는 칸으로 옮긴다. */
	async function renamed(to: string) {
		await reload();
		await tick();
		if (!toolbar?.isConnected) return;
		showResult(`파일 이름을 바꿨습니다: ${to}.html`, { id: 'deck-renamed' });
		return document.querySelector<HTMLElement>(`[data-deck-menu="${to}"]`) ?? toolbar.querySelector('input') ?? undefined;
	}

	const nameTheme = (id: string) => themeName(themesUrl, id);
	// 테마를 더하거나 고치면 세대가 바뀐다
	$effect(() => {
		void generation;
		return loadThemes(themesUrl);
	});

	const editUrl = (id: string) => workspace === undefined ? resolve('/(hub)/(live)/decks/[id]/edit', { id })
		: resolve('/(hub)/w/[name]/decks/[id]/edit', { name: workspace, id });
	const cite = (id: string, name: string) => void copyDeckReference(deckReference({ id, name, workspace }, location.origin + editUrl(id)));
	const actions = $derived({
		workspace, editUrl, presentUrl, finalsOf, themeName: nameTheme, cite, requestExport,
		...(writable && { duplicate, remove, ...(live && { keep }), ...(renaming && { rename }) })
	});
	// 라이브의 그림은 덱의 입력에만 묶는다. 작업 공간은 첫 자리만 고쳐도 목록의 요약과 세대가 같을 수 있다.
	let pictureTurn = $state(before === null ? 0 : nextPictureTurn());
	/** 작업 공간은 세대와 그림 차례를 함께 보내 감시가 멈춘 곳을 다시 열지 않는다. */
	const thumbnailUrl = (id: string, input: string | undefined, turn: number): string => {
		const path = firstThumbnail(id);
		if (input !== undefined) {
			// 입력이나 세대가 앞 값으로 돌아와도 브라우저가 진행 중인 옛 요청에 합치지 않게 한다.
			const prefix = turn === 0 ? '' : `turn=${turn}&`;
			return `${path}?${prefix}input=${encodeURIComponent(input)}`;
		}
		return `${path}?generation=${encodeURIComponent(generation ?? '')}&revision=${pictureTurn}`;
	};

	let failed = $state(false);
	let skeleton = $state(untrack(() => firstSkeleton));

	const form = $derived(ListForm.of(view.get(FORM_VIEW)));
	const query = $derived(DeckQuery.of(view.get(QUERY_VIEW)));
	const sort = $derived(form === ListForm.TABLE ? DeckSort.of(view.get(SORT_VIEW)) : DeckSort.RECENT);
	const shown = $derived(list === null ? null : sortList(filterList(list, query), sort, nameTheme));
	const byRecent = $derived(list && sortList(list, DeckSort.RECENT, nameTheme));
	const recent = $derived(byRecent?.decks[0]);
	const count = $derived(list === null || shown === null ? null : countText(list, shown, query));

	// 받기가 겹치면 마지막에 시작한 것의 결과만 쓴다(먼저 시작한 것이 늦게 끝나도 덮지 않는다). 화면이 사라진 뒤에는 어느 받기의
	// 결과도 쓰지 않고 알리지 않으며, 새 받기를 시작하지 않는다
	const turns = createLoadTurns();
	let announced: string | undefined;
	let loadingFor: string | undefined;

	/** 고친 덱의 카드가 앞으로 옮겨 가면 브라우저가 그 안의 초점을 거둔다. 새 목록을 그린 뒤에도 남아 있는 요소면 초점을 돌려준다. */
	function keepFocus() {
		const focused = document.activeElement;
		if (!(focused instanceof HTMLElement) || !focused.closest('[data-deck-id]')) return;
		void tick().then(() => {
			if (document.activeElement === document.body) focused.focus({ preventScroll: true });
		});
	}

	/** 마지막에 시작한 받기. 겹쳐서 대신한 받기까지 포함한다 */
	let latest: Promise<void> = Promise.resolve();

	/** 목록을 받는다. quiet 이면 뼈대를 띄우지 않고, 받지 못해도 앞 목록을 그대로 둔다. 다른 받기가 대신하면 새 목록을 그리기 전에 끝난다 */
	const load = (url: string, quiet: boolean, revision?: string): Promise<void> => (latest = receive(url, quiet, revision));
	const receive = async (url: string, quiet: boolean, revision?: string): Promise<void> => {
		const request = new AbortController();
		const current = turns.start(request);
		if (!current()) return;
		loadingFor = announced;
		revisions.started(revision);
		const settle = settleOnLoad();
		// fetch 는 창에 묶인 함수라 그대로 넘겨 다른 this 로 부르면 던진다. 감싸서 넘긴다
		const pending = loadDeckList({ url, fetch: (input) => fetch(input, { signal: request.signal }) });
		const reveal = (): void => {
			if (current() && list === null) skeleton = true;
		};
		const got = quiet ? await pending : await revealWhenSlow(pending, { win: window, slow: reveal });
		if (!current()) return;
		loadingFor = undefined;
		const missed = revisions.finished(got);
		if (missed !== undefined) return load(url, quiet, missed);
		skeleton = false;
		if (got === null) {
			failed = true;
			if (list !== null) showFailure(DECKS_UNREADABLE, retry, '다시 불러오기');
		} else {
			// 실패하거나 뒤늦은 응답은 앞 그림을 그대로 둔다. 새 세대는 주소 자체가 바뀐다.
			if (!live && refreshed && (announced === undefined || announced === generation)) pictureTurn = nextPictureTurn();
			keepFocus();
			received = got;
			refreshed = true;
			rememberList(url, got);
			settle();
			failed = false;
			clearFailure(DECKS_UNREADABLE);
		}
	};

	/** 목록을 다시 받아 그릴 때까지 기다린다. 받는 사이에 온 알림이 이 받기를 대신하면 그 받기를 기다린다 */
	const reload = async (): Promise<void> => {
		void load(listUrl, list !== null);
		for (let seen: Promise<void> | undefined; seen !== latest;) await (seen = latest);
	};

	const retry = (): void => {
		if (access === null) refreshAccess();
		void load(listUrl, list !== null);
	};

	$effect(() => {
		const url = listUrl;
		untrack(() => void load(url, false));
	});

	$effect(() => attachList(workspace, reload, {
		has: (id) => received === null || [...received.decks, ...received.unreadable].some((deck) => deck.id === id),
		showRemoved: () => removed.show(toolbar?.querySelector<HTMLElement>('[data-removed-decks]') ?? undefined)
	}));

	// 이 화면이 떠 있는 동안 시작을 들은 이동의 수. 거르개를 치는 얕은 이동도, 갔다가 되돌아오거나 같은 주소로 가는 이동도 센다. 이동이
	// 시작되면 돌고 있던 레이아웃 다시 읽기의 결과가 버려진다. 앞 이동이 끝나기 전에 겹쳐 시작된 이동(느린 페이지 이동 중에 누른
	// 링크나 친 거르개)은 SvelteKit 이 시작을 알리지 않는다. 그런 이동은 진행 중인 이동을 가리키는 값(navigating.complete. 이동마다
	// 새 약속이고 끝나면 null)이 바뀐 것으로 안다
	let moves = 0;
	beforeNavigate(() => {
		moves += 1;
	});

	// 다시 받는 동안 새 세대가 또 오면, 다 받은 뒤 마지막으로 알린 세대에 맞춰 다시 받는다. 조용히 받는 것은 목록이 이미 있을 때만이다.
	// 첫 목록을 받는 도중이면 이 받기가 첫 받기를 대신하므로, 늦으면 뼈대를 띄운다
	const sync = createListSync({
		known: () => generation,
		moves: () => moves,
		pending: () => navigating.complete,
		refresh: async (wanted) => {
			// 앞 세대의 레이아웃을 기다리는 동안 decks 알림으로 이미 다음 세대를 읽었거나 읽고 있을 수 있다.
			// 작업 공간은 목록에 세대가 없어 라이브처럼 다음 세대를 이미 받았다고 볼 수 없다.
			const covered = loadingFor === undefined
				? !failed && list?.generation === wanted
				: live && loadingFor === wanted;
			await Promise.all([covered ? undefined : load(listUrl, list !== null), invalidateAll()]);
			await tick();
		}
	});

	// 화면을 떠나면 제 실패 알림도 걷는다. 다른 화면에서는 그 알림의 다시 불러오기가 할 일이 없다
	onDestroy(() => {
		checking?.abort();
		counting?.abort();
		turns.stop();
		sync.stop();
		clearFailure(DECKS_UNREADABLE);
	});

	// 구독이 끝나면(다시 붙지 않고 닫히면) 그 사실과 다시 읽기를 알린다. 구독을 새로 만들거나 화면이 사라지면 그 알림을 걷는다
	$effect(() => {
		const events = new EventSource(eventsUrl);
		let greeted = false;
		let connected = false;
		let interrupted = false;
		let reconnections = 0;
		const listeners = new AbortController();
		const { signal } = listeners;
		refreshAccess();
		events.addEventListener('library', refreshAccess, { signal });
		if (live) {
			void countFinals();
			events.addEventListener('finals', () => void countFinals(), { signal });
			events.addEventListener('subscribed', ({ lastEventId }: MessageEvent<string>) => void recount(lastEventId), { signal });
		}
		events.addEventListener('error', () => { interrupted = true; }, { signal });
		events.addEventListener('open', () => {
			if (connected || interrupted) {
				if (onWriteReconnect) {
					const turn = ++reconnections;
					const wasStopped = writeStopped === true;
					checking?.abort();
					void onWriteReconnect().then(() => {
						// 중지가 풀린 경우에는 상태 효과가 이미 권한을 다시 읽는다.
						const stillStopped = untrack(() => writeStopped === true);
						if (!signal.aborted && turn === reconnections && !wasStopped && !stillStopped) refreshAccess();
					});
				} else refreshAccess();
				// 끊긴 동안의 최종본 알림은 오지 않는다. 다시 붙으면 한 번 센다.
				if (live) void countFinals();
				// 작업 공간의 인사는 끊긴 동안 놓친 덱 변경을 알려주지 않는다. 같은 세대여도 한 번 읽는다.
				else {
					greeted = false;
					void load(listUrl, list !== null);
				}
			}
			connected = true;
			interrupted = false;
		}, { signal });
		events.addEventListener('build', (event: MessageEvent<string>) => {
			const built = readBuildGeneration(event.data);
			if (built === null) return;
			if (greeted && built === generation) pictureTurn = nextPictureTurn();
			greeted = true;
			announced = built;
			sync.built(built);
		}, { signal });
		events.addEventListener('decks', (event: MessageEvent<string>) => {
			const revision = readDeckRevision(event.data);
			if (revision === null) return;
			// build와 decks 사이에 연결이 끊겼다면 재접속 인사는 이미 다른 세대의 판일 수 있다.
			const changed = revisions.changed(revision);
			if (changed || (loadingFor !== undefined && loadingFor !== announced)) void load(listUrl, list !== null, revision);
		}, { signal });
		watchEventsEnd(events, {
			show: (notice) => showFailure(notice.message, notice.run, notice.action),
			reload: () => location.reload()
		});
		return () => {
			listeners.abort();
			events.close();
			clearFailure(EVENTS_ENDED);
		};
	});

	const setQuery = (text: string): void => {
		void view.set(QUERY_VIEW, text, { shallow: true });
	};

	/** 누른 단추가 사라지므로 초점을 검색 칸으로 옮긴다. */
	const clearQuery = (): void => {
		setQuery('');
		toolbar?.querySelector('input')?.focus();
	};

	const setForm = (next: ListForm): void => {
		void view.set(FORM_VIEW, next.search, { shallow: true });
	};

	const setSort = (next: DeckSort): void => {
		void view.set(SORT_VIEW, next.search, { shallow: true });
	};

	/** 조작부 줄. 틀의 머리줄 바로 아래에 붙으므로, 붙은 줄의 아래 끝까지가 목록을 가리는 높이다 */
	let toolbar = $state<HTMLElement | null>(null);
	const covered = (): number => (toolbar === null ? 0 : stuckBottom(toolbar, window));

	// 명령 팔레트의 「새 덱」. 쓰기 권한을 안 뒤에 열고, 닫으면 새 덱 단추로 초점이 간다
	$effect(() => {
		const button = toolbar?.querySelector<HTMLElement>('[data-new-deck]');
		if (view.get(NEW_VIEW) === null || !access || !button) return;
		if (writable) untrack(() => starter.show(button));
		void view.set(NEW_VIEW, null, { shallow: true });
	});

	// 빈 상태의 자리. 목록 자리의 가운데에 선다
	const STATE = 'flex flex-col items-center gap-1.5 px-page py-16 text-center';
</script>

<div class="flex min-w-0 flex-col" data-testid="deck-list" data-generation={generation ?? ''}>
	<DeckToolbar {query} {form} {count} onquery={setQuery} onform={setForm} onremoved={(opener) => removed.show(opener)} bind:element={toolbar}
		oncreate={writable ? (opener) => starter.show(opener) : undefined} />
	<StartDeck bind:this={starter} list={byRecent} {writable} {workspace} {thumbnailUrl} blank={(opener) => dialog.show(null, opener)} {duplicate} />
	<KeepDialog bind:this={keeper} />
	<ExportDeck bind:this={exporter} decks={list?.decks ?? []} urls={fileUrls} rename={actions.rename} />
	{#if renaming}<RenameDeck bind:this={renamer} ports={renaming} deckIdIssue={creation.deckIdIssue} {taken} {renamed} />{/if}
	<RemovedDecks bind:this={removed} url={removedUrl} {workspace} decks={received} {writable}
		restore={(deck, commit) => void restoreRemoved({ ...deck, workspace, ports: removal }, commit, () => loadRemovedDecks(removedUrl, AbortSignal.timeout(RECORD_MS)))} />
	<!-- 알림의 「다시 열기」는 다른 창이 열려 있어도 눌린다. 나중에 놓인 창이 위에 보이므로 마지막에 둔다 -->
	<CreateDeck bind:this={dialog} ports={creation} {writable} {taken} retry={refreshAccess}
		themes={listedThemes(themesUrl)} recentTheme={recent?.edited === undefined ? undefined : recent.theme} />
	{#if access === null && !(failed && list === null)}
		<div class="flex items-center gap-2 border-b px-page py-1 text-muted-foreground" role="status">
			쓰기 권한을 확인하지 못했습니다.
			<Button size="sm" variant="outline" class="[@media(hover:none)]:h-11" onclick={refreshAccess}>다시 확인</Button>
		</div>
	{/if}

	{#if list !== null && shown !== null}
		{#if list.decks.length + list.unreadable.length === 0}
			<div class={STATE} data-testid="deck-list-empty">
				<p class="text-sm font-semibold text-balance">덱이 없습니다.</p>
				<p class="max-w-md text-pretty text-muted-foreground">
					{writable ? '새 덱을 눌러 첫 덱을 만드세요.' : '내용 폴더의 decks/ 아래에 덱 폴더를 두면 여기에 보입니다.'}
				</p>
				<a
					href={AUTHORING_GUIDE}
					target="_blank"
					rel="noopener noreferrer"
					class="touch-target mt-1 rounded-sm font-medium underline decoration-muted-foreground underline-offset-4 outline-none hover:decoration-foreground hover:decoration-2 focus-visible:ring-2 focus-visible:ring-ring">덱 작성 문서</a
				>
			</div>
		{:else if shown.decks.length + shown.unreadable.length === 0}
			<div class={STATE} data-testid="deck-list-no-match">
				<p class="text-sm font-semibold text-balance">검색 결과가 없습니다.</p>
				<Button variant="outline" class="mt-1 [@media(hover:none)]:h-11" onclick={clearQuery}>필터 해제</Button>
			</div>
		{:else if form === ListForm.TABLE}
			<DeckTable list={shown} {sort} onsort={setSort} {...actions} />
		{:else}
			<DeckGrid list={shown} {...actions} {thumbnailUrl} {covered} />
		{/if}
	{:else if skeleton}
		<DeckSkeleton {form} {live} />
	{:else if failed}
		<LoadFailure message={DECKS_UNREADABLE} {retry} data-testid="deck-list-failure" />
	{/if}
</div>
