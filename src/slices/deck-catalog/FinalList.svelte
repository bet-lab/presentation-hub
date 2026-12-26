<!--
	최종본 목록 화면(/decks/finals/). 모든 덱의 최종본을 새것부터 보인다. 덱을 지워도 최종본은 남으므로 덱의 카드가 아니라 제 목록에 둔다.
	이름을 바꾸거나 지우고, 최종본으로 새 덱을 만든다. 다른 탭이나 동기화가 최종본을 바꾸면 finals 알림을, 원래 덱을 지우거나 되돌리면
	decks 알림을 듣고 다시 받는다.
-->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import { onDestroy, tick, untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import { clearFailure, showFailure } from '$hub-ui/parts/failure-toast.ts';
	import LoadFailure from '$hub-ui/parts/LoadFailure.svelte';
	import SearchField from '$hub-ui/parts/SearchField.svelte';
	import Toolbar from '$hub-ui/parts/Toolbar.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import CreateDeck from './CreateDeck.svelte';
	import { attachList, isHidden, removeDeck, settleOnLoad } from './deck-removal.svelte.ts';
	import DeckSkeleton from './DeckSkeleton.svelte';
	import DeckTabs from './DeckTabs.svelte';
	import { EVENTS_ENDED, watchEventsEnd } from './events-end.client.ts';
	import { loadFinals, removeFinal, restoreFinal } from './final-requests.client.ts';
	import { lengthText, madeText } from './final-text.client.ts';
	import type { FinalListJson, FinalRow } from './final.wire.ts';
	import FinalActions from './FinalActions.svelte';
	import FinalPicture from './FinalPicture.svelte';
	import { revealWhenSlow } from './list-load.client.ts';
	import { DeckQuery, ListForm, QUERY_VIEW } from './list-view.values.ts';
	import type { DeckView } from './list.wire.ts';
	import type { DeckCreation } from './ports.ts';
	import RenameFinal from './RenameFinal.svelte';

	let { eventsUrl, creation, view, openFinals }: {
		eventsUrl: string;
		creation: DeckCreation;
		view: DeckView;
		/** 다른 화면에 있을 때 이 목록을 연다 */
		openFinals(): Promise<void>;
	} = $props();

	const UNREADABLE = '최종본 목록을 불러오지 못했습니다.';
	/** 지우기와 되돌리기를 덱의 것과 나누는 이름. 작업 공간의 이름에는 없는 글자를 쓴다 */
	const SHELF = '/finals';
	const CHECK_MS = 120_000;
	const now = Date.now();

	let received = $state.raw<FinalListJson | null>(null);
	let failed = $state(false);
	let skeleton = $state(false);
	let turn: AbortController | undefined;
	/** 마지막에 시작한 조회가 돌려줄 알림의 판 */
	let latest: Promise<string | null> | undefined;
	let create: CreateDeck;
	let naming: RenameFinal;
	let toolbar = $state<HTMLElement | null>(null);

	const finals = $derived(received?.finals.filter(({ id }) => !isHidden(id, SHELF)) ?? []);
	const query = $derived(DeckQuery.of(view.get(QUERY_VIEW)));
	const shown = $derived(finals.filter(({ name, deck }) => query.hits(deck.id, name, deck.title)));
	const count = $derived(received && (query.active ? `${finals.length}개 가운데 ${shown.length}개` : `최종본 ${finals.length}개`));

	async function load(): Promise<void> {
		turn?.abort();
		const { signal } = (turn = new AbortController());
		const settle = settleOnLoad();
		const pending = loadFinals(resolve('/finals.json'), signal);
		latest = pending.then((list) => list?.revision ?? null);
		const list = received ? await pending : await revealWhenSlow(pending, { win: window, slow: () => { skeleton = !signal.aborted; } });
		if (signal.aborted) return;
		skeleton = false;
		failed = list === null;
		if (list) {
			received = list;
			settle();
			clearFailure(UNREADABLE);
		} else if (received) showFailure(UNREADABLE, () => void load(), '다시 불러오기');
	}

	/** 구독할 때 오는 인사의 판이 마지막 조회의 판과 같으면 그 사이에 빠진 알림이 없다. 다르거나 판을 모르면 다시 읽는다. */
	async function told(event: Event) {
		const id = event instanceof MessageEvent ? event.lastEventId : '';
		if (id.startsWith('greeting:')) {
			const reading = latest;
			const revision = await reading;
			// 기다리는 사이에 시작한 조회는 구독보다 늦어 빠진 것이 없다. 화면을 떠났으면 읽지 않는다.
			if (latest !== reading || turn?.signal.aborted || id === 'greeting:' + revision) return;
		}
		await load();
	}

	$effect(() => {
		// 읽은 목록을 다시 읽으므로, 목록이 올 때마다 연결부터 새로 하지 않게 한다.
		untrack(() => void load());
		const detach = attachList(SHELF, load);
		const events = new EventSource(eventsUrl);
		let connected = false;
		for (const kind of ['finals', 'decks']) events.addEventListener(kind, (event) => void told(event));
		// 끊긴 동안의 알림은 오지 않는다. 다시 붙으면 한 번 읽는다.
		events.addEventListener('open', () => { if (connected) void load(); connected = true; });
		watchEventsEnd(events, {
			show: (notice) => showFailure(notice.message, notice.run, notice.action), reload: () => location.reload()
		});
		return () => {
			events.close();
			detach();
			clearFailure(EVENTS_ENDED);
		};
	});

	onDestroy(() => {
		turn?.abort();
		clearFailure(UNREADABLE);
	});

	/** 여기서는 덱 목록을 받지 않는다. 최종본의 원래 덱이 아닌 이름은 서버가 가린다 */
	const taken = (id: string) => finals.some(({ deck }) => deck.exists && deck.id === id);

	const setQuery = (text: string): void => {
		void view.set(QUERY_VIEW, text, { shallow: true });
	};

	/** 누른 단추가 사라지므로 초점을 검색 칸으로 옮긴다. */
	const clearQuery = (): void => {
		setQuery('');
		toolbar?.querySelector('input')?.focus();
	};

	const urlOf = (id: string) => resolve('/api/finals/[id]', { id });

	/** 카드가 사라지기 전에 이웃을 찾아 둔다. 다음 카드, 앞 카드, 목록을 오가는 링크의 차례로 초점을 옮긴다. */
	async function remove({ id, name, etag }: FinalRow, menu: HTMLElement) {
		const menus = [...document.querySelectorAll<HTMLElement>('[data-deck-menu]')];
		const at = menus.indexOf(menu);
		const next = menus[at + 1] ?? menus[at - 1] ?? toolbar?.querySelector<HTMLElement>('a');
		void removeDeck({
			id, name, etag, workspace: SHELF, what: '최종본',
			ports: {
				deleteDeckFile: async (input) => {
					const result = await removeFinal({ url: urlOf(id), etag: input.etag, signal: AbortSignal.timeout(CHECK_MS) });
					return result.ok ? { ok: true, commit: result.value } : result;
				},
				restoreDeckFile: async (input) => {
					const result = await restoreFinal({ url: urlOf(id), commit: input.commit, signal: AbortSignal.timeout(CHECK_MS) });
					return result.ok ? { ok: true, etag: result.value.etag } : result;
				},
				openList: openFinals
			}
		});
		await tick();
		next?.focus();
	}

	const actions = $derived(received?.writable ? {
		copy: (final: FinalRow, opener: HTMLElement) => create.show({ final }, opener),
		rename: (final: FinalRow, opener: HTMLElement) => naming.show(final, opener),
		remove
	} : {});

	const STATE = 'flex flex-col items-center gap-1.5 px-page py-16 text-center';
</script>

<div class="flex min-w-0 flex-col" data-testid="final-list">
	<Toolbar bind:element={toolbar} data-testid="final-toolbar" class="max-md:flex-wrap">
		<SearchField value={query.text} label="최종본 검색" placeholder="이름이나 덱으로 검색" oninput={(event) => setQuery(event.currentTarget.value)} />
		<DeckTabs now="finals" />
		{#snippet end()}
			{#if count !== null}
				<p class="text-2xs text-muted-foreground tabular-nums max-sm:sr-only" data-testid="final-count">{count}</p>
			{/if}
		{/snippet}
	</Toolbar>
	<CreateDeck bind:this={create} ports={creation} writable={received?.writable === true} {taken} retry={() => void load()} />
	<RenameFinal bind:this={naming} renamed={(final) => {
		if (received) received = { ...received, finals: received.finals.map((row) => row.id === final.id ? final : row) };
	}} />

	{#if received && finals.length + received.unreadable.length === 0}
		<div class={STATE} data-testid="final-list-empty">
			<p class="text-sm font-semibold text-balance">보관한 최종본이 없습니다.</p>
			<p class="max-w-md text-pretty break-keep text-muted-foreground">
				덱 편집 화면의 ‘최종본’이나 덱 목록의 ⋯ 메뉴에서 보관하면 그때의 모습이 여기에 남습니다. 나중에 덱을 고쳐도 바뀌지 않습니다.
			</p>
		</div>
	{:else if received && query.active && shown.length === 0}
		<div class={STATE} data-testid="final-list-no-match">
			<p class="text-sm font-semibold text-balance">검색 결과가 없습니다.</p>
			<Button variant="outline" class="mt-1 [@media(hover:none)]:h-11" onclick={clearQuery}>필터 지우기</Button>
		</div>
	{:else if received}
		<div class="overflow-hidden">
			<ul class="-mr-px grid grid-cols-[repeat(auto-fill,minmax(min(100%,var(--spacing-card)),1fr))]" aria-label="최종본">
				{#each shown as final (final.id)}
					<li class="flex min-w-0 flex-col border-r border-b" data-testid="final-card" data-final-id={final.id}>
						<div class="relative border-b bg-canvas p-pane">
							<FinalPicture {final} />
							<!-- 그림은 발표 단추와 같은 곳으로 가므로 키보드와 읽기 프로그램에는 단추만 드러낸다. -->
							<a class="absolute inset-0" href={resolve('/finals/[id]', { id: final.id })} target="_blank" rel="external noopener"
								tabindex="-1" aria-hidden="true" title="발표 (새 탭)"></a>
						</div>
						<div class="flex min-w-0 flex-col gap-1 px-pane py-2">
							<div class="flex min-w-0 items-center gap-2">
								<h2 class="min-w-0 flex-1 truncate font-medium" title={final.name}>{final.name}</h2>
								<FinalActions {final} {...actions} />
							</div>
							<p class="flex min-w-0 items-baseline gap-1.5 text-2xs text-muted-foreground">
								{#if final.deck.exists}
									<a class="truncate rounded-xs underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
										href={resolve('/(hub)/(live)/decks/[id]/edit', { id: final.deck.id })} title={final.deck.title}>{final.deck.title}</a>
								{:else}
									<span class="truncate" title={final.deck.title}>{final.deck.title}</span>
									<span class="shrink-0">(지운 덱)</span>
								{/if}
							</p>
							<p class="flex min-w-0 flex-wrap gap-x-3 text-2xs text-muted-foreground tabular-nums">
								<span>{madeText(final.made, now)}</span>
								<span>{lengthText(final)}</span>
							</p>
						</div>
					</li>
				{/each}
				{#each query.active ? [] : received.unreadable as final (final.id)}
					<li class="flex min-w-0 flex-col border-r border-b" data-testid="final-card" data-final-id={final.id} data-unreadable="">
						<div class="border-b p-pane">
							<div class="flex aspect-video flex-col items-center justify-center gap-1.5 text-destructive">
								<CircleAlertIcon class="size-4" aria-hidden="true" />
								<p class="font-medium">최종본을 불러오지 못했습니다.</p>
							</div>
						</div>
						<div class="flex min-w-0 flex-col gap-1 px-pane py-2">
							<p class="truncate font-mono text-2xs text-muted-foreground" title={final.id}>{final.id}</p>
							<p class="text-2xs break-keep text-destructive">{final.message}</p>
						</div>
					</li>
				{/each}
			</ul>
		</div>
	{:else if skeleton}
		<DeckSkeleton form={ListForm.GRID} live={false} />
	{:else if failed}
		<LoadFailure message={UNREADABLE} retry={() => void load()} data-testid="final-list-failure" />
	{/if}
</div>
