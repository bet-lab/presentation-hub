<!--
	장면 선택은 주소에서 읽고, 화면 하나가 세대 알림을 한 번만 구독한다.
	새 세대에는 목록과 무대를 함께 새로 읽고, 빌드 실패에는 마지막 성공 세대를 그대로 둔다.
-->
<script lang="ts">
	import { onDestroy, onMount, tick } from 'svelte';
	import { beforeNavigate, invalidateAll } from '$app/navigation';
	import { navigating } from '$app/state';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import PanelRightIcon from '@lucide/svelte/icons/panel-right';
	import LayoutGridIcon from '@lucide/svelte/icons/layout-grid';
	import XIcon from '@lucide/svelte/icons/x';
	import ZoomInIcon from '@lucide/svelte/icons/zoom-in';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import { IsMobile } from '$hub-ui/hooks/is-mobile.svelte.ts';
	import { clearFailure, showFailure } from '$hub-ui/parts/failure-toast.ts';
	import SearchField from '$hub-ui/parts/SearchField.svelte';
	import Toolbar from '$hub-ui/parts/Toolbar.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { playableIds, sceneFamilies } from './compare.client.ts';
	import { createDeckChoices } from './deck-choices.svelte.ts';
	import { chosenDeck, DECK_VIEW, type DeckPages } from './deck-choices.wire.ts';
	import { chosenScope, findScenes, indexScenes, SCOPE_VIEW, USED_SCOPE, UNUSED_SCOPE } from './scene-search.client.ts';
	import AddToDeck from './AddToDeck.svelte';
	import BuildErrors from './BuildErrors.svelte';
	import SceneGrid from './SceneGrid.svelte';
	import SceneComparison from './SceneComparison.svelte';
	import SceneScope from './SceneScope.svelte';
	import { EVENTS_ENDED, watchEventsEnd } from './events-end.client.ts';
	import {
		buildErrors,
		chosenScene,
		readBuildEvent,
		renderedGeneration,
		SCENE_VIEW,
		type SceneScreenJson,
		type SceneView,
		type ScreenBuildJson
	} from './catalog.wire.ts';
	import { createGenerationSync } from './generation-sync.client.ts';
	import type { SceneRequestSlot } from './request-slot.client.ts';

	let {
		stage,
		generation,
		view,
		eventsUrl,
		deckPages,
		request
	}: {
		stage: SceneScreenJson;
		/** 틀이 아는 세대(레이아웃이 실은 세대 id). 틀의 테마 오류와 명령 팔레트의 장면이 이 세대의 것이다 */
		generation: string | null;
		/** 주소의 보기 상태. 고른 장면을 SCENE_VIEW 이름으로 읽고 바꾼다 */
		view: SceneView;
		/** 빌드 알림(SSE)의 주소. 바뀌면 앞 구독을 닫고 새로 연다 */
		eventsUrl: string;
		/** 슬라이드를 넣을 덱을 고르고 그 편집기로 가는 주소 */
		deckPages: DeckPages;
		request: SceneRequestSlot;
	} = $props();

	const AUTHORING_GUIDE = 'https://github.com/bet-lab/presentation-hub/blob/main/skills/authoring-scenes/SKILL.md';

	const listId = $props.id();
	// 목록을 접는 기준은 이 화면의 md 배치에 맞춘다.
	const mobile = new IsMobile(768);
	const gridOnly = $derived(view.get('view') === 'grid');
	let expanded = $derived(gridOnly || !mobile.current);
	let cards = $state<SceneGrid>();
	async function gridView(grid: boolean) {
		await view.set('view', grid ? 'grid' : null, { shallow: true });
		await tick();
		if (grid && gridOnly) cards?.focusCurrent();
	}

	// 입력 칸과 열린 메뉴·대화창이 먼저 Esc를 쓴다. 허브의 다른 영역에서는 보기를 바꾸지 않는다.
	function escape(event: KeyboardEvent) {
		if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing || event.repeat ||
			event.metaKey || event.altKey || event.ctrlKey || event.shiftKey || gridOnly || !current || !interactive) return;
		const target = event.target;
		if (!(target instanceof Element) || (target !== document.body && !target.closest('[data-scene-catalog]')) ||
			target.closest('input, textarea, select, [contenteditable], [aria-expanded="true"][aria-haspopup]') ||
			document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [data-slot="command"]')) return;
		event.preventDefault();
		void gridView(true);
	}
	let toggle = $state<HTMLElement | null>(null);
	let query = $state('');
	let large = $state(false);
	let toolbar = $state(0);
	let live = $state<ScreenBuildJson | null>(null);
	let interactive = $state(false);
	// 첫 응답이 오기 전에 목록 그림이 무대의 테마와 글꼴을 받을 연결을 차지하지 않게 한다.
	let picturesEnabled = $state(false);
	// 격자에서 이미 받은 그림은 미리보기로 돌아갈 때도 그대로 둔다.
	$effect(() => { if (gridOnly) enablePictures(); });
	const enablePictures = () => { picturesEnabled = true; };

	// 작업 공간의 알림과 그림은 같은 접두사를 쓴다. 첫 인사 뒤 같은 세대가 다시 와도 그림을 새로 받는다.
	let revision = $state(0);
	let deckRevision = $state(0);
	const base = $derived(eventsUrl.slice(0, eventsUrl.lastIndexOf('/')));
	const thumbnailUrl = (id: string): string =>
		`${base}/scenes/${encodeURIComponent(id)}/thumbnail?generation=${encodeURIComponent(stage.generation?.id ?? '')}&revision=${revision}&width=384`;

	const scenes = $derived(stage.generation?.scenes ?? []);
	const current = $derived(chosenScene(scenes, view.get(SCENE_VIEW)));
	const build = $derived(live ?? stage.lastBuild);
	const errors = $derived(buildErrors(build));
	const general = $derived(errors.filter((error) => !scenes.some((scene) => scene.id === error.scene)));
	const broken = $derived(errors.length - general.length);
	const decks = createDeckChoices({ url: () => deckPages.list, revision: () => deckRevision });
	const deck = $derived(chosenDeck(decks.list ?? [], view.get(DECK_VIEW)));
	const scope = $derived(chosenScope(view.get(SCOPE_VIEW), decks.list ?? []));
	const playable = $derived(playableIds(scenes));
	const index = $derived(indexScenes(scenes, decks.list ?? []));
	const waiting = $derived(!decks.list && (scope === USED_SCOPE || scope === UNUSED_SCOPE));
	const found = $derived(waiting ? [] : findScenes(index, { query, scope, playable }));
	const narrowed = $derived(!!query.trim() || !!scope);

	/** 장면만 바꿀 때는 작업 공간과 나머지 보기 상태, 스크롤·초점을 그대로 둔다. */
	const choose = (id: string): void => {
		void view.set(SCENE_VIEW, id, { shallow: true });
	};

	/** 목록을 여닫는다. 휴대폰 폭에서는 목록과 무대가 위아래로 이어지므로 바뀐 것이 보이게 화면을 맨 위로 올린다. */
	async function show(open: boolean) {
		if (expanded === open) return;
		expanded = open;
		if (!mobile.current) return;
		await tick();
		scrollTo(0, 0);
	}

	/**
	 * 목록에서 고른다. 휴대폰 폭에서는 목록이 무대를 창 밖으로 밀어내므로 접고, 사라진 카드의 초점은 목록을 다시 여는 단추로 옮긴다.
	 * 검색어와 목록의 스크롤은 남아 다시 열면 보던 자리다.
	 */
	async function pick(id: string) {
		if (gridOnly) {
			await view.set(SCENE_VIEW, id, { shallow: true });
			await gridView(false);
			if (mobile.current) { await tick(); toggle?.focus({ preventScroll: true }); }
			return;
		}
		choose(id);
		if (!mobile.current) return;
		toggle?.focus({ preventScroll: true });
		void show(false);
	}

	/** 검색 칸에서 Enter 를 누르면 보이는 첫 장면을 고른다. 한글을 조합하는 Enter 는 글을 맺을 뿐이다. */
	function chooseFirst(event: KeyboardEvent) {
		const first = [...sceneFamilies(found).values()][0]?.[0];
		if (event.key !== 'Enter' || event.isComposing || !query.trim() || !first) return;
		event.preventDefault();
		pick(first.id);
	}

	// 이 화면이 떠 있는 동안 시작을 들은 이동의 수. 장면을 고르는 얕은 이동도, 갔다가 되돌아오거나 고른 장면을 다시 고르는 이동도 센다.
	// 이동이 시작되면 돌고 있던 다시 읽기의 결과가 버려진다. 앞 이동이 끝나기 전에 겹쳐 시작된 이동(느린 페이지 이동 중에 누른 링크나
	// 고른 장면)은 SvelteKit 이 시작을 알리지 않는다. 그런 이동은 진행 중인 이동을 가리키는 값(navigating.complete. 이동마다 새
	// 약속이고 끝나면 null)이 바뀐 것으로 안다
	let moves = 0;
	beforeNavigate(() => {
		moves += 1;
	});

	// 다시 읽는 동안 세대가 또 바뀌면, 다 읽은 뒤 마지막으로 알린 세대에 맞춰 다시 읽는다. 화면이 사라지면 더 읽지 않는다.
	// 슬라이드 목록의 세대와 틀이 아는 세대가 다르면 어느 세대도 그리는 것이 아니다. 알림이 오면 다시 읽어 둘을 맞춘다(다른 화면에서
	// 알림을 놓친 채 이 화면으로 오면 목록만 새 세대다)
	const sync = createGenerationSync({
		rendered: () => renderedGeneration(stage.generation?.id ?? null, generation),
		moves: () => moves,
		pending: () => navigating.complete,
		refresh: async () => {
			await invalidateAll();
			await tick();
		}
	});
	onDestroy(() => sync.stop());

	$effect(() => {
		const events = new EventSource(eventsUrl);
		let greeted = false;
		events.addEventListener('build', (event: MessageEvent<string>) => {
			const build = readBuildEvent(event.data);
			if (build === null) return;
			live = build;
			if (build.ok) {
				if (greeted && build.generation === stage.generation?.id) revision += 1;
				greeted = true;
				sync.built(build.generation);
			}
		});
		// 구독할 때의 인사는 지금 상태일 뿐 덱이 바뀌었다는 뜻이 아니다
		events.addEventListener('decks', (event: MessageEvent<string>) => {
			if (!event.lastEventId.startsWith('greeting:')) deckRevision += 1;
		});
		watchEventsEnd(events, {
			show: (notice) => showFailure(notice.message, notice.run, notice.action),
			reload: () => location.reload()
		});
		return () => {
			events.close();
			clearFailure(EVENTS_ENDED);
		};
	});

	onMount(() => {
		// 서버가 그린 단추를 너무 일찍 눌러 선택을 잃지 않게 한다. 첫 그림도 그 뒤에 청한다.
		interactive = true;
		// 플레이어 문서를 받지 못해 응답이 없어도 목록은 쓸 수 있어야 한다.
		const fallback = window.setTimeout(enablePictures, 15_000);
		return () => window.clearTimeout(fallback);
	});
</script>

<svelte:window onkeydown={escape} />

<div data-scene-catalog class="flex min-h-body min-w-0 flex-col" style:--covered="{toolbar}px">
	{#if current}
		<Toolbar bind:height={toolbar} status={broken ? `빌드 오류 ${broken}건` : ''} class="flex-wrap">
			<SearchField label="컴포넌트 검색" placeholder="이름, 글, 덱으로 검색" class="min-w-0 max-md:w-auto max-md:flex-1 max-md:basis-20" bind:value={query}
				oninput={(event) => { if (event.currentTarget.value) void show(true); }} onkeydown={chooseFirst} />
			<!-- 휴대폰 폭에서는 목록을 편 동안에만 둘째 줄에 둔다. 접은 동안에는 거를 목록이 없다. -->
			<div class={['flex shrink-0 items-center gap-field max-md:order-last max-md:w-full', (!expanded || !interactive) && 'max-md:hidden']}>
				<SceneScope {scope} ready={!!decks.list} decks={decks.list ?? []} {view} class="w-44 max-md:min-w-0 max-md:flex-1" onchange={() => void show(true)} />
				<ToggleButton title="큰 썸네일" pressed={large} aria-controls={listId} onclick={() => { large = !large; void show(true); }}>
					<ZoomInIcon aria-hidden="true" /><span class="md:max-lg:sr-only">큰 썸네일</span>
				</ToggleButton>
			</div>
			{#snippet end()}
				<span role="status" class="text-muted-foreground tabular-nums max-sm:sr-only" data-testid="scene-count">
					{narrowed ? `${found.length} / ${scenes.length}개` : `${scenes.length}개`}
				</span>
				<Button variant="outline" aria-label={gridOnly ? '미리보기' : '격자 보기'} aria-controls={listId} disabled={!interactive} onclick={() => void gridView(!gridOnly)}>
					{#if gridOnly}
						<PanelRightIcon aria-hidden="true" />미리보기
					{:else}
						<LayoutGridIcon aria-hidden="true" /><span>격자<span class="max-sm:hidden">&nbsp;보기</span></span>
					{/if}
				</Button>
				{#if !gridOnly}
					<Button bind:ref={toggle} variant="outline" aria-expanded={expanded} aria-controls={listId} disabled={!interactive} onclick={() => void show(!expanded)}>
						<span><span class="sr-only">컴포넌트 </span>목록</span><ChevronDownIcon class={expanded ? 'rotate-180' : ''} aria-hidden="true" />
					</Button>
				{/if}
			{/snippet}
		</Toolbar>
	{/if}
	<div class={['flex min-w-0 flex-1 flex-col', current && 'panes', !gridOnly && 'md:flex-row', gridOnly && 'grid-only']}>
		<section
			aria-label="컴포넌트 목록" hidden={current && !expanded}
			class={['min-w-0 shrink-0', gridOnly ? 'grid-panel flex flex-col' : current ? ['list max-md:border-b md:flex md:w-60 md:flex-col md:border-r md:max-lg:portrait:border-t md:max-lg:portrait:border-r-0 lg:w-80 xl:w-108 2xl:w-144', !interactive && 'max-md:hidden'] : 'max-lg:border-b']}
			data-testid="scene-list" data-generation={stage.generation?.id ?? ''}
		>
			{#if current}
				<SceneGrid bind:this={cards} id={listId} {gridOnly} usage={decks.list ? index.usage : undefined} {scenes} {found} {current} {large} {playable} wanted={gridOnly + scope + ' ' + query} {expanded} {errors} choose={pick} {thumbnailUrl} {interactive} {picturesEnabled}>
					{#snippet empty()}
						{#if waiting}
							<p role="status">{decks.failed ? '덱 목록을 불러오지 못했습니다.' : '덱 목록을 불러오는 중입니다.'}</p>
							{#if decks.failed}<Button variant="outline" onclick={() => decks.retry()}>다시 불러오기</Button>{/if}
						{:else}<p>{scope ? '고른 범위에 맞는 컴포넌트가 없습니다.' : '검색에 맞는 컴포넌트가 없습니다.'}</p>{/if}
						{#if scope}
							<Button variant="outline" class="[@media(hover:none)]:min-h-11" onclick={() => void view.set(SCOPE_VIEW, null, { shallow: true })}>전체에서 찾기</Button>
						{/if}
					{/snippet}
				</SceneGrid>
			{:else}
				<div class="flex flex-col items-start gap-1 p-pane">
					<p class="text-sm text-balance">컴포넌트가 없습니다.</p>
					<a
						href={AUTHORING_GUIDE}
						target="_blank"
						rel="noopener noreferrer"
						class="rounded-sm font-medium underline decoration-muted-foreground underline-offset-4 outline-none hover:decoration-foreground hover:decoration-2 focus-visible:ring-2 focus-visible:ring-ring">컴포넌트 작성 문서</a
					>
				</div>
			{/if}
		</section>

		<div class={gridOnly ? 'order-first' : 'flex min-w-0 flex-1 flex-col'}>
			{#if general.length}
				<div class="p-pane"><BuildErrors errors={general} /></div>
			{/if}
			{#if build?.skipped?.length}
				<details class="border-b px-page py-2">
					<summary class="cursor-pointer text-warning">목록에서 제외한 항목 {build.skipped.length}개</summary>
					<ul class="mt-2 max-h-40 space-y-1 overflow-y-auto wrap-anywhere">
						{#each build.skipped as item, i (i)}
							<li>{item.root === 'hub' ? '허브' : '콘텐츠'} · <code class="font-mono text-2xs">{item.path}</code> · {item.reason}</li>
						{/each}
					</ul>
				</details>
			{/if}
			{#if !gridOnly && current && !found.some((item) => item.id === current.id)}
				<p class="m-auto p-4 text-muted-foreground" role="status">목록에서 컴포넌트를 선택하면 여기에 미리보기가 표시됩니다.</p>
			{:else if !gridOnly && current && stage.generation}
				<SceneComparison generation={stage.generation} {current} {view} {deck} {decks} themeNames={`/api${base}/themes`} {choose} {request} onPreview={enablePictures}>
					{#snippet tools()}
						<AddToDeck scene={current} {view} pages={deckPages} {decks} chosen={deck} />
						<Button variant="ghost" size="icon" class="[@media(hover:none)]:size-11" aria-label="미리보기 닫기" title="미리보기 닫기 · Esc" aria-keyshortcuts="Escape" onclick={() => void gridView(true)}>
							<XIcon aria-hidden="true" />
						</Button>
					{/snippet}
				</SceneComparison>
			{/if}
		</div>
	</div>
</div>

<style>
	/*
		768px 이상에서는 목록과 무대가 도구 줄 아래의 창 안에 함께 서고 목록만 안에서 스크롤한다. 어느 카드를 골라도 무대가 보인다.
		창이 좁고 세로로 길면 무대를 위에 크게 두고 남는 높이를 목록에 준다. 768px 보다 좁으면 목록이 무대 위에 펼쳐지고, 고르면 접힌다.
	*/
	.panes {
		--top: calc(var(--spacing-bar) + max(var(--covered), var(--spacing-bar)));
	}
	.grid-panel {
		height: calc(100svh - var(--top));
	}
	@media (width >= 48rem) {
		.list {
			position: sticky;
			top: var(--top);
			height: calc(100svh - var(--top));
		}
	}
	@media (48rem <= width < 64rem) and (orientation: portrait) {
		.panes:not(.grid-only) {
			flex-direction: column-reverse;
			justify-content: flex-end;
			height: calc(100svh - var(--top));
		}
		.list {
			position: static;
			flex: 1 1 0;
			width: auto;
			min-height: calc(var(--spacing) * 40);
		}
	}
</style>
