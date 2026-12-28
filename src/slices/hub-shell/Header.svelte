<!--
	머리줄. 사이드바 여닫기 단추와 지금 페이지의 제목을 한 줄에 두고, 오른쪽 끝에 작업 공간 고르개와 틀의 테마 오류 단추를 차례로 둔다.
	제목은 한 줄이고 자리가 모자라면 말줄임으로 자른다. 고르개는 지금 있는 곳(라이브 또는 그 작업 공간)의 이름을 보인다.
	화면을 옮기는 데 오래 걸리면 아래 선 위에 진행 선을 보인다(OpeningLine.svelte).
	여닫기 단추의 이름은 사이드바의 상태를 따른다. 좁은 화면에서는 사이드바가 시트이므로 시트의 열림을 따른다.
-->
<script lang="ts">
	import { page } from '$app/state';
	import { ViewQuery } from './view-query.values.ts';
	import { currentViewSearch } from './view-state.svelte.ts';
	import { choosingAt, DECKS, editingAt, SLIDES } from './pages.values.ts';
	import { resolve } from '$app/paths';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import type { shareReviewPath } from './review-path.svelte.ts';
	import { onMount } from 'svelte';
	import PanelLeftIcon from '@lucide/svelte/icons/panel-left';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Separator } from '$hub-ui/ui/separator/index.ts';
	import * as SidebarPart from '$hub-ui/ui/sidebar/index.ts';
	import { takeEarlyPress } from './early-press.client.ts';
	import type { ExperimentMode } from './experiment.wire.ts';
	import type { ShellThemeErrorJson } from './shell-generation.wire.ts';
	import type { ShellWorkspaceJson } from './shell-workspace.wire.ts';
	import RecentRemovals from '$hub-ui/parts/RecentRemovals.svelte';
	import OpeningLine from './OpeningLine.svelte';
	import SyncStatus from './SyncStatus.svelte';
	import ThemeErrors from './ThemeErrors.svelte';
	import WorkspaceMenu from './WorkspaceMenu.svelte';

	let {
		path,
		title,
		workspace,
		unread,
		themeErrors,
		reviewAction,
		onreview,
		onfallback,
		experiment = $bindable(null)
	}: {
		path?: ReturnType<typeof shareReviewPath>['place'] | undefined;
		title: string;
		/** 작업 공간 화면이면 그 작업 공간, 라이브 화면이면 null 이다 */
		workspace: ShellWorkspaceJson | null;
		/** 아직 보지 않은 답이 온 요청의 수 */
		unread: number;
		/** 지금 세대를 만들 때 테마 정적 검사에 걸린 것 */
		themeErrors: readonly ShellThemeErrorJson[];
		reviewAction: string | null;
		onreview: () => void;
		onfallback: () => void;
		/** 열어 둔 실험 창. 메뉴와 명령 팔레트가 함께 연다 */
		experiment?: ExperimentMode | null;
	} = $props();

	const catalog = $derived(DECKS.route.is(page.route.id) || SLIDES.route.is(page.route.id));
	// 보기만 바꿨다가 돌아오면 같은 검색과 정렬을 연다. 새 덱 창처럼 동작을 일으키는 값은 빼 둔다.
	let decks = $state<ViewQuery['search']>('');
	let slides = $state<ViewQuery['search']>('');
	let space = $state<string>();
	$effect(() => {
		if (space !== workspace?.name) {
			space = workspace?.name;
			decks = slides = '';
		}
		if (!catalog) return;
		const bySlide = SLIDES.route.is(page.route.id);
		const query = ViewQuery.of(currentViewSearch());
		const kept = ['q', 'sort', bySlide ? 'from' : 'view'].reduce((result, key) => result.with(key, query.get(key)), ViewQuery.of(''));
		if (bySlide) slides = kept.search;
		else decks = kept.search;
	});
	const query = $derived(path?.slide ? new URLSearchParams({ segment: path.slide.id, beat: String(path.slide.beat) }) : null);
	let syncVisible = $state(false);
	/** 동기화를 멈춘 충돌에서 온 실험. 실험 창이 이 실험을 고른 채 열린다 */
	let conflict = $state<string | null>(null);

	const sidebar = SidebarPart.useSidebar();
	const shown = $derived(sidebar.isMobile ? sidebar.openMobile : sidebar.open);

	onMount(() => {
		if (takeEarlyPress('sidebar')) sidebar.toggle();
	});
	// 좁은 화면에서는 사이드바가 닫혀 있어 새 답의 수가 보이지 않는다
	const news = $derived(sidebar.isMobile && !shown && unread > 0);
</script>

<!-- 작업 공간 메뉴를 머리줄 안에 그리므로 본문에 붙는 어느 줄(편집기의 도구 줄은 z-10)보다 위에 둔다 -->
<!-- 여닫기 단추의 아이콘이 사이드바 머리의 아이콘과 같은 세로줄에, 오른쪽 끝이 본문의 좌우 여백(px-page)에 선다 -->
<!-- 실험이면 바탕이 사이드바와 같은 회색이다. 라이브로 알고 실험을 고치거나 그 반대로 하지 않게, 어느 화면에서나 머리줄만 보고 가린다 -->
<header class="sticky top-0 z-20 flex h-bar shrink-0 items-center gap-2 border-b pr-page pl-2.5 {workspace === null ? 'bg-background' : 'bg-sidebar'}">
	<Button
		variant="ghost"
		size="icon-sm"
		aria-label={shown ? '사이드바 접기' : news ? `사이드바 펴기 · 새 답 ${unread}건` : '사이드바 펴기'}
		aria-expanded={shown}
		class="touch-target relative text-muted-foreground"
		data-early="sidebar"
		onclick={() => sidebar.toggle()}
	>
		<PanelLeftIcon />
		{#if news}<span aria-hidden="true" class="absolute top-0 right-0 size-2 rounded-full bg-primary ring-2 ring-background"></span>{/if}
	</Button>
	<Separator orientation="vertical" class="my-auto h-4 self-auto!" />
	{#if catalog && !page.error}
		<h1 class="sr-only">{title}</h1>
		<nav aria-label="덱 보기 방식" class="flex shrink-0 rounded-md border bg-background p-0.5 text-xs font-medium">
			{#each [DECKS, SLIDES] as item (item.id.name)}
				<a class="touch-target rounded px-2 py-1 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-selected aria-[current=page]:font-semibold aria-[current=page]:text-selected-foreground sm:px-3"
					aria-current={item.route.is(page.route.id) ? 'page' : undefined}
					href={workspace ? resolve(`${item.route.workspace.id}${item === SLIDES ? slides : decks}`, { name: workspace.name })
						: resolve(`${item.route.live.id}${item === SLIDES ? slides : decks}`)}>{item.label} 보기</a>
			{/each}
		</nav>
	{:else if (editingAt(page.route.id) || choosingAt(page.route.id)) && !page.error && !page.data.missing}
		<nav aria-label="현재 경로" class="flex min-w-0 items-center gap-1 text-xs sm:gap-2 sm:text-sm">
			<a class="touch-target shrink-0 rounded-sm font-medium underline underline-offset-4 hover:text-selected focus-visible:ring-2 focus-visible:ring-ring"
				href={workspace ? resolve(`/(hub)/w/[name]/decks${decks}`, { name: workspace.name }) : resolve(`/(hub)/(live)/decks${decks}`)}>덱 목록</a>
			<ChevronRight aria-hidden="true" class="size-3 shrink-0 text-muted-foreground" />
			<h1 class="truncate font-semibold sm:text-base" aria-current="page" {title}>{title}</h1>
		</nav>
	{:else if workspace && path !== undefined}
		<nav aria-label="현재 경로" class="flex min-w-0 items-center gap-1 text-xs sm:text-sm">
			<a class="touch-target shrink-0 underline underline-offset-4 hover:text-selected" href={resolve('/(hub)/w/[name]/decks', { name: workspace.name })}>덱</a>
			<ChevronRight aria-hidden="true" class="size-3 shrink-0 text-muted-foreground" />
			{#if path}
				<a class="touch-target flex min-w-0 items-center gap-1 underline underline-offset-4 hover:text-selected" title={path.title}
					href={query ? resolve(`/(hub)/w/[name]/decks/[id]/edit?${query}`, { name: workspace.name, id: path.id })
						: resolve('/(hub)/w/[name]/decks/[id]/edit', { name: workspace.name, id: path.id })}>
					<span class="hidden min-w-0 truncate sm:block">{path.title}</span>
					<span class="shrink-0">{path.slide ? path.slide.number + '번 편집' : '덱 편집'}</span>
				</a>
				<ChevronRight aria-hidden="true" class="size-3 shrink-0 text-muted-foreground" />
			{/if}
			<h1 class="shrink-0 font-semibold sm:text-base" aria-current="page" {title}><span class="max-sm:sr-only">{title}</span><span class="sm:hidden" aria-hidden="true">비교</span></h1>
		</nav>
	{:else}
		<h1 class="min-w-0 truncate pl-1 text-base font-semibold" {title}>{title}</h1>
	{/if}
	<RecentRemovals />
	{#if workspace === null}
		<SyncStatus bind:visible={syncVisible} {reviewAction} {onreview} {onfallback}
			onresolve={(name) => { conflict = name; experiment = 'manage'; }} />
	{/if}
	<WorkspaceMenu {workspace} alignEnd={!syncVisible || workspace !== null} bind:mode={experiment} bind:chosen={conflict} />
	<ThemeErrors errors={themeErrors} />
	<OpeningLine />
</header>
