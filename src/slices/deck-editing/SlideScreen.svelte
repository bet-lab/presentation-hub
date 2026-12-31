<!--
	모든 덱의 슬라이드를 모아 보는 화면. 찾기 전에는 덱마다 한 줄씩 최근에 고친 덱부터 놓고, 찾거나 덱 하나를 고르면 내용이 같은 슬라이드를
	하나로 묶어 한 격자에 놓는다. 여러 장을 골라 새 덱을 만들거나 있는 덱에 넣고, 덱에서 지운다.
	찾는 말(?q=)과 볼 덱(?from=), 차례(?sort=)는 주소의 보기 상태다. 목록은 다른 화면에 다녀와도 앞서 받은 것부터 그린다.
-->
<script lang="ts" module>
	import type { Snippet } from 'svelte';
	import type { createDeckFile } from './save.client.ts';
	import type { deckIdIssue } from './deck.wire.ts';
	import type { DeckLanguage, ThemeLanguages } from './ports.ts';

	/** 새 덱 창에 넘기는 슬라이드. 내용은 창이 뜬 뒤에 읽는다 */
	export type ChosenSlides = {
		count: number; theme: string; language?: DeckLanguage | undefined; read(signal: AbortSignal): ReturnType<typeof deckOfSlides>;
		/** 고른 테마로 바꿔 그린 모습. quiet면 언어가 맞지 않는 까닭을 창이 따로 적었다 */
		preview: Snippet<[theme: string, language: DeckLanguage | undefined, quiet: boolean]>;
	};

	/** 새 덱 창이 받는 것. ports와 themesUrl은 배선이 정하고 나머지는 이 화면이 안다 */
	export type NewDeckProps = {
		ports: {
			workspace?: string;
			languages: ThemeLanguages;
			deckIdIssue: typeof deckIdIssue;
			createDeckFile(input: Omit<Parameters<typeof createDeckFile>[0], 'signal'>): ReturnType<typeof createDeckFile>;
			openEditor(id: string): Promise<void>;
			openList(): Promise<void>;
		};
		themesUrl: string;
		writable: boolean;
		taken(id: string): boolean;
		retry(): void;
	};
</script>

<script lang="ts">
	import { tick, untrack, type Component } from 'svelte';
	import AtSignIcon from '@lucide/svelte/icons/at-sign';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { clearFailure, showFailure } from '$hub-ui/parts/failure-toast.ts';
	import LoadFailure from '$hub-ui/parts/LoadFailure.svelte';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import SearchField from '$hub-ui/parts/SearchField.svelte';
	import Toolbar from '$hub-ui/parts/Toolbar.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Skeleton } from '$hub-ui/ui/skeleton/index.ts';
	import { copyReference } from './editor-tab.svelte.ts';
	import { deckOfSlides, mostChosen, sharedLanguage } from './slide-change.client.ts';
	import { deckRows, decksOf, findSlides, slideOrder, slidesOf, stillPicked, type FoundSlide, type Slide } from './slide-find.client.ts';
	import { createSlideSource, type OpenEvents } from './slide-source.svelte.ts';
	import { shelf } from './picture-shelf.svelte.ts';
	import SlideRow from './SlideRow.svelte';
	import { slideShot, slidesReference, themedSlides, tileGrid } from './slide-view.client.ts';
	import { attachSlides, isGone } from './slide-work.svelte.ts';
	import SlideAdd from './SlideAdd.svelte';
	import SlideRemove from './SlideRemove.svelte';
	import SlideTile from './SlideTile.svelte';
	import SlideViewer from './SlideViewer.svelte';
	import ThemedSlides from './ThemedSlides.svelte';

	let { workspace: name, listUrl, eventsUrl, accessUrl, openEvents, view: address, newDeck, whole = $bindable(false) }: {
		/** 없으면 라이브다 */
		workspace?: string;
		listUrl: string;
		eventsUrl: string;
		accessUrl: string;
		openEvents: OpenEvents;
		view: { get(name: string): string | null; set(name: string, value: string | null, options: { shallow: boolean }): Promise<void> };
		/** 고른 슬라이드로 시작하는 새 덱 창과 그 창이 받을 것 */
		newDeck: { Dialog: Component<NewDeckProps, { show(chosen: ChosenSlides, trigger: HTMLElement): void }> } & Omit<NewDeckProps, 'writable' | 'taken' | 'retry'>;
		/** 찾지도, 덱 하나를 보지도 않고 모든 덱을 보이는 중이다. 이 화면이 정해 알려 준다 */
		whole?: boolean;
	} = $props();

	const { Dialog: NewDeck, ...making } = $derived(newDeck);
	const UNREAD = '슬라이드 목록을 불러오지 못했습니다.';
	/** 다른 목록 화면과 같은 글이다. 같은 글의 알림은 하나만 뜬다 */
	const ENDED = '파일 변경이 이 화면에 자동으로 반영되지 않습니다. 화면을 새로고침하세요.';
	const workspace = untrack(() => name);
	const source = createSlideSource(() => ({ workspace, list: listUrl, events: eventsUrl, access: accessUrl, openEvents }));

	let toolbarHeight = $state(0);
	let width = $state(1176);
	let slow = $state(false);
	/** 고를 때 본 슬라이드. 화면에는 지금 목록에서 다시 찾은 chosen을 쓴다 */
	let picked = $state.raw<readonly Slide[]>([]);
	/** 이어서 고를 때 처음 고른 슬라이드 */
	let anchor: string | null = null;
	let viewer: SlideViewer;
	let adder: SlideAdd;
	let remover: SlideRemove;
	let creator = $state<ReturnType<typeof NewDeck>>();
	/** 새 덱 창을 열 때 고른 슬라이드 */
	let gathered = $state.raw<readonly Slide[]>([]);

	const slides = $derived(source.list ? slidesOf(source.list).filter((slide) => !isGone(slide, workspace)) : []);
	/** 넣을 수 있는 덱과 이미 쓴 id. 슬라이드가 없는 덱도 든다 */
	const decks = $derived(decksOf(source.list ?? { decks: [] }));
	const filled = $derived(decks.filter((deck) => deck.slides.length));
	const query = $derived(address.get('q') ?? '');
	/** 주소의 덱이 여기에 없으면 모든 덱을 본다 */
	const selectedDeck = $derived(filled.find(({ id }) => id === address.get('from')));
	const from = $derived(selectedDeck?.id ?? null);
	const order = $derived(slideOrder(address.get('sort')));
	const searching = $derived(!!query.trim());
	const flat = $derived(searching || from !== null || order === 'title');
	const found = $derived(findSlides(slides, { query, from, order }));
	const rows = $derived(flat ? [] : deckRows(slides, order));
	const grid = $derived(tileGrid(width));
	const writable = $derived(source.access?.writable === true);
	const byKey = $derived(new Map(slides.map((slide) => [slide.key, slide])));
	const chosen = $derived(stillPicked(picked, byKey));
	const places = $derived(new Map([...Map.groupBy(slides, ({ same }) => same)]));
	const wrap = (slide: Slide): FoundSlide => ({ slide, excerpt: null, places: [slide, ...(places.get(slide.same) ?? []).filter((other) => other !== slide)] });
	/** 차례를 고르는 칸. 같은 값도 찾을 때와 덱 하나를 볼 때는 뜻이 달라 이름을 바꿔 적는다 */
	const orders = $derived([
		{ value: 'recent', label: searching ? '관련도순' : from !== null ? '덱의 차례' : '덱 수정순' },
		...(from === null ? [{ value: 'deck', label: '덱 이름순' }] : []), { value: 'title', label: '제목순' }
	]);

	const editUrl = (id: string, segment?: string): string => {
		const search: '' | `?${string}` = segment === undefined ? '' : `?${new URLSearchParams({ segment, beat: '0' })}`;
		return workspace === undefined ? resolve(`/(hub)/(live)/decks/[id]/edit${search}`, { id }) :
			resolve(`/(hub)/w/[name]/decks/[id]/edit${search}`, { name: workspace, id });
	};
	const space = {
		...(workspace !== undefined && { workspace }),
		// eslint-disable-next-line svelte/no-navigation-without-resolve -- editUrl 이 resolve() 로 짓는다
		openDeck: (id: string, segment?: string) => { void goto(editUrl(id, segment)); }
	};

	// 주소의 덱이 있는지는 목록을 받아야 안다. 그 전에는 모든 덱을 보이는 중이라고 하지 않는다.
	$effect(() => { whole = !searching && (address.get('from') === null || (source.list !== null && from === null)); });
	$effect(() => untrack(source.follow));
	$effect(() => attachSlides(workspace, source.load));
	$effect(() => {
		if (source.failed && source.list) showFailure(UNREAD, () => void source.load(), '다시 불러오기');
		else clearFailure(UNREAD);
		return () => clearFailure(UNREAD);
	});
	$effect(() => {
		if (!source.ended) return;
		showFailure(ENDED, () => location.reload(), '새로고침');
		return () => clearFailure(ENDED);
	});
	$effect(() => {
		const timer = setTimeout(() => { slow = true; }, 300);
		return () => clearTimeout(timer);
	});
	$effect(() => {
		const now = byKey;
		untrack(() => viewer.renew((key) => { const slide = now.get(key); return slide && wrap(slide); }));
	});

	const set = (field: string, value: string | null) => { void address.set(field, value, { shallow: true }); };
	let back: HTMLButtonElement | null = $state(null);
	async function showDeck(id: string) {
		await address.set('from', id, { shallow: true });
		await tick();
		if (from !== id) return;
		window.scrollTo({ top: 0, behavior: 'instant' });
		back?.focus({ preventScroll: true });
	}

	const orderOf = (slide: Slide) => chosen.indexOf(slide) + 1;

	/** 화면에 놓인 차례에서 앞에 고른 것부터 여기까지 */
	function reach(list: readonly FoundSlide[], at: number): string[] {
		const start = list.findIndex(({ slide }) => slide.key === anchor);
		if (start < 0) return [list[at].slide.key];
		const keys = list.slice(Math.min(start, at), Math.max(start, at) + 1).map(({ slide }) => slide.key);
		return start > at ? keys.reverse() : keys;
	}

	function pick(list: readonly FoundSlide[], at: number, range: boolean) {
		const { key } = list[at].slide;
		if (range) add(reach(list, at));
		else toggle(key);
		anchor = key;
	}

	/** 크게 보다가 고르면 목록으로 돌아가 이어서 고른다. 고르기를 풀 때는 보던 슬라이드에 남는다 */
	function pickViewed({ key }: Slide) {
		if (!isChosen(key)) viewer.hide();
		toggle(key);
		anchor = key;
	}

	const isChosen = (key: string) => chosen.some((slide) => slide.key === key);
	/** 이미 고른 것은 제 차례에 두고 나머지를 뒤에 잇는다. 고른 뒤에 바뀐 것은 지금 내용으로 새로 고른다 */
	function add(keys: readonly string[]) {
		const more = keys.flatMap((key) => isChosen(key) ? [] : byKey.get(key) ?? []);
		picked = [...picked.filter(({ key }) => !more.some((slide) => slide.key === key)), ...more];
	}
	function toggle(key: string) {
		if (isChosen(key)) picked = picked.filter((slide) => slide.key !== key);
		else add([key]);
	}
	const clear = () => { picked = []; anchor = null; };
	const copy = (list: readonly Slide[]) => copyReference(slidesReference(list, (id) => location.origin + editUrl(id), workspace));

	function create(button: HTMLElement) {
		const slides = gathered = chosen;
		creator?.show({
			count: slides.length, theme: mostChosen(slides).theme, language: sharedLanguage(slides), preview: themed,
			read: (signal) => deckOfSlides(slides, signal, space)
		}, button);
	}

	const positions = new Map<string, number>();
	// 숨겨진 탭에서는 첫 화면을 그릴 때까지 IntersectionObserver가 오지 않을 수 있다.
	// 자리 표시자와 같은 세 줄만 먼저 청한다. 실제로 보이는 칸은 SlidePicture가 우선한다.
	$effect(() => {
		const { columns, picture } = grid;
		const initial = flat ? found.slice(0, columns * 3) : rows.slice(0, 3).flatMap(({ deck, slides }) => {
			const start = positions.get(deck.id) ?? 0;
			return slides.slice(start, start + columns);
		});
		const release = initial.map(({ slide }) => {
			const shot = slideShot(slide, workspace, picture);
			return shot && shelf.want(shot, 'next');
		});
		return () => { for (const drop of release) drop?.(); };
	});
	let body: HTMLElement;
	/** 크게 보기를 닫으면 보던 슬라이드의 칸으로 돌아온다. 그 칸이 화면에 없으면 검색 칸이다 */
	async function leaveViewer({ key }: Slide) {
		await tick();
		const tile = body.querySelector<HTMLElement>(`[data-slide="${CSS.escape(key)}"] [data-slide-open]`);
		(tile ?? body.parentElement?.querySelector('input'))?.focus();
	}
</script>

{#snippet tiles(list: readonly FoundSlide[], inDeck: boolean, stop?: number, navigate?: (event: KeyboardEvent) => void)}
	{#each list as item, at (item.slide.key)}
		<SlideTile found={item} shot={slideShot(item.slide, workspace, grid.picture)} {query} {inDeck} order={orderOf(item.slide)} picking={chosen.length > 0}
			tabindex={stop === undefined || stop === at ? 0 : -1} {navigate} view={() => viewer.show(list, at)} pick={(range) => pick(list, at, range)} />
	{/each}
{/snippet}

<!-- 고른 슬라이드의 줄이 창 아래에 붙도록 창 높이만큼 늘인다. 이 화면 아래에 다른 구역이 이어지면 늘이지 않는다. -->
<div class="flex min-h-body min-w-0 flex-col has-[~section]:min-h-0" data-slide-list>
	<Toolbar views wrap bind:height={toolbarHeight}>
		<SearchField class="shrink-0 @max-xl:max-w-none" label="슬라이드 검색" placeholder="본문, 노트, 덱 이름" value={query}
			oninput={(event) => set('q', event.currentTarget.value)} />
		{#snippet filters()}
			<NativeSelect aria-label="덱" class="w-56 @max-4xl:w-auto @max-4xl:flex-1" bind:value={() => from ?? '', (id) => set('from', id)}>
				<option value="">모든 덱</option>
				{#each filled as deck (deck.id)}<option value={deck.id}>{deck.title}</option>{/each}
			</NativeSelect>
			<NativeSelect aria-label="차례" class="w-44 @max-4xl:w-auto @max-4xl:flex-1" bind:value={() => orders.some(({ value }) => value === order) ? order : 'recent', (next) => set('sort', next === 'recent' ? null : next)}>
				{#each orders as { value, label } (value)}<option {value}>{label}</option>{/each}
			</NativeSelect>
		{/snippet}
		{#snippet end()}
			{#if source.list}<span role="status" class="text-muted-foreground tabular-nums" data-slide-count>{flat ? found.length : slides.length}장</span>{/if}
		{/snippet}
	</Toolbar>
	{#if selectedDeck}
		<div class="sticky top-bar z-5 flex min-w-0 items-center gap-3 border-b bg-background px-page py-1 md:top-[calc(var(--spacing-bar)+var(--toolbar-height))]" style:--toolbar-height="{toolbarHeight}px">
			<Button bind:ref={back} variant="outline" size="sm" class="[@media(hover:none)]:min-h-11" onclick={() => set('from', null)}>
				전체 슬라이드로 돌아가기
			</Button>
			<h2 class="min-w-0 truncate font-semibold" title={selectedDeck.title}>{selectedDeck.title}</h2>
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- editUrl 이 resolve() 로 짓는다 -->
			<Button variant="ghost" size="sm" class="ml-auto [@media(hover:none)]:min-h-11" href={editUrl(selectedDeck.id)}>덱 편집</Button>
		</div>
	{/if}

	<div class="flex-1 px-page py-4" bind:this={body} bind:clientWidth={null, (value) => { width = (value ?? 0) - 32; }}>
		{#if !source.list}
			{#if source.failed}
				<LoadFailure message={UNREAD} retry={() => void source.load()} />
			{:else if slow}
				<div class="grid gap-x-4 gap-y-5" style:grid-template-columns="repeat({grid.columns}, minmax(0, 1fr))" aria-hidden="true" data-slide-skeleton>
					{#each { length: grid.columns * 3 }, at (at)}<div class="grid gap-1.5"><Skeleton class="aspect-video" /><Skeleton class="h-4 w-3/4" /></div>{/each}
				</div>
			{/if}
		{:else}
			{#if source.list.unreadable.length}
				<p class="mb-3 text-muted-foreground">읽지 못한 덱 {source.list.unreadable.length}개의 슬라이드는 빠져 있습니다.</p>
			{/if}
			{#if !slides.length}
				<p class="px-page py-16 text-center text-muted-foreground">아직 슬라이드가 없습니다.</p>
			{:else if flat}
				{#if found.length}
					<ul class="grid gap-x-4 gap-y-5" style:grid-template-columns="repeat({grid.columns}, minmax(0, 1fr))" aria-label="슬라이드">
						{@render tiles(found, from !== null)}
					</ul>
				{:else}<p class="text-muted-foreground">검색에 맞는 슬라이드가 없습니다.</p>{/if}
			{:else}
				{#each rows as { deck, slides: own } (deck.id)}
					<SlideRow {deck} count={own.length} columns={grid.columns} {positions} showAll={showDeck}>
						{#snippet children(stop, navigate)}{@render tiles(own, true, stop, navigate)}{/snippet}
					</SlideRow>
				{/each}
			{/if}
		{/if}
	</div>

	{#if chosen.length}
		<div class="sticky bottom-0 z-5 flex min-h-bar flex-wrap items-center gap-2 border-t bg-background px-page py-1.5 [@media(hover:none)]:[&_[data-slot=button]]:min-h-11"
			role="region" aria-label="고른 슬라이드" data-slide-bar>
			<span class="font-medium tabular-nums" role="status">{chosen.length}장 고름</span>
			<Button variant="ghost" size="sm" onclick={clear}>모두 해제</Button>
			<div class="ml-auto flex flex-wrap items-center gap-2">
				<Button variant="ghost" size="icon" class="[@media(hover:none)]:min-w-11" aria-label="에이전트용 주소 복사" title="에이전트용 주소 복사" onclick={() => copy(chosen)}><AtSignIcon aria-hidden="true" /></Button>
				{#if writable}
					<Button variant="outline" onclick={(event) => remover.show(chosen.map(wrap), event.currentTarget)}>삭제</Button>
					<Button variant="outline" onclick={(event) => adder.show(chosen, event.currentTarget)}>덱에 넣기</Button>
					<Button onclick={(event) => create(event.currentTarget)}>새 덱 만들기</Button>
				{/if}
			</div>
		</div>
	{/if}
</div>

<SlideViewer bind:this={viewer} {workspace} {writable} editUrl={({ deck, id }) => editUrl(deck.id, id)} picked={({ key }) => isChosen(key)} closed={leaveViewer}
	pick={pickViewed} copy={(slide) => copy([slide])}
	add={(slide) => { viewer.hide(); adder.show([slide], null); }} remove={(item) => { viewer.hide(); remover.show([item], null); }} />
{#snippet themed(theme: string, language: DeckLanguage | undefined, quiet: boolean)}
	<ThemedSlides {theme} {language} {quiet} {workspace} slides={themedSlides(gathered, workspace)} />
{/snippet}
<SlideAdd bind:this={adder} {decks} {space} added={clear} />
<SlideRemove bind:this={remover} {space} removing={clear} />
<NewDeck {...making} bind:this={creator} {writable} taken={(id) => decks.some((deck) => deck.id === id) || !!source.list?.unreadable.some((deck) => deck.id === id)}
	retry={() => void source.load()} />

<style>
	/* 고른 슬라이드의 단추가 알림에 가리지 않게 알림을 그 줄 위로 올린다. */
	:global(body:has([data-slide-bar]) [data-sonner-toaster][data-y-position='bottom']) { margin-bottom: calc(var(--spacing) * 11); }
</style>
