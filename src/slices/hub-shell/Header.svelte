<!--
	머리줄. 사이드바 여닫기 단추와 지금 페이지의 제목을 한 줄에 두고, 오른쪽 끝에 작업 공간 고르개와 틀의 테마 오류 단추를 차례로 둔다.
	제목은 한 줄이고 자리가 모자라면 말줄임으로 자른다. 고르개는 지금 있는 곳(라이브 또는 그 작업 공간)의 이름을 보인다.
	화면을 옮기는 데 오래 걸리면 아래 선 위에 진행 선을 보인다(OpeningLine.svelte).
	여닫기 단추의 이름은 사이드바의 상태를 따른다. 좁은 화면에서는 사이드바가 시트이므로 시트의 열림을 따른다.
-->
<script lang="ts">
	import { page } from '$app/state';
	import type { ViewQuery } from './view-query.values.ts';
	import { choosingAt, editingAt } from './pages.values.ts';
	import { resolve } from '$app/paths';
	import * as Breadcrumb from '$hub-ui/ui/breadcrumb/index.ts';
	import type { shareReviewPath } from './review-path.svelte.ts';
	import { onMount } from 'svelte';
	import PanelLeftIcon from '@lucide/svelte/icons/panel-left';
	import CircleArrowUpIcon from '@lucide/svelte/icons/circle-arrow-up';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Separator } from '$hub-ui/ui/separator/index.ts';
	import * as SidebarPart from '$hub-ui/ui/sidebar/index.ts';
	import { takeEarlyPress } from './early-press.client.ts';
	import type { ExperimentMode } from './experiment.wire.ts';
	import type { HubNotice } from './hub-update.client.ts';
	import type { ShellThemeErrorJson } from './shell-generation.wire.ts';
	import type { ShellWorkspaceJson } from './shell-workspace.wire.ts';
	import RecentRemovals from '$hub-ui/parts/RecentRemovals.svelte';
	import OpeningLine from './OpeningLine.svelte';
	import SyncStatus from './SyncStatus.svelte';
	import ThemeErrors from './ThemeErrors.svelte';
	import WorkspaceMenu from './WorkspaceMenu.svelte';

	let {
		openEvents,
		decks,
		path,
		title,
		workspace,
		unread,
		themeErrors,
		reviewAction,
		notice,
		onreview,
		onfallback,
		oninfo,
		experiment = $bindable(null)
	}: {
		openEvents?: (url: string) => import('./editor-entry.client.ts').Events;
		decks: ViewQuery['search'];
		path?: ReturnType<typeof shareReviewPath>['place'] | undefined;
		title: string;
		/** 작업 공간 화면이면 그 작업 공간, 라이브 화면이면 null 이다 */
		workspace: ShellWorkspaceJson | null;
		/** 아직 보지 않은 답이 온 요청의 수 */
		unread: number;
		/** 지금 세대를 만들 때 테마 정적 검사에 걸린 것 */
		themeErrors: readonly ShellThemeErrorJson[];
		reviewAction: string | null;
		/** 이 탭을 연 뒤에 허브가 업데이트됐거나, 이 기기의 업데이트가 실패했거나 하루 넘게 밀렸다. 누르면 허브 정보가 열린다 */
		notice: HubNotice | null;
		onreview: () => void;
		onfallback: () => void;
		oninfo: () => void;
		/** 열어 둔 실험 창. 메뉴와 명령 팔레트가 함께 연다 */
		experiment?: ExperimentMode | null;
	} = $props();

	const inDeck = $derived((editingAt(page.route.id) || choosingAt(page.route.id)) && !page.error && !page.data.missing);
	const reviewing = $derived(workspace !== null && path !== undefined);
	const query = $derived(path?.slide ? new URLSearchParams({ segment: path.slide.id, beat: String(path.slide.beat) }) : null);
	/** 동기화를 멈춘 충돌에서 온 실험. 실험 창이 이 실험을 고른 채 열린다 */
	let conflict = $state<string | null>(null);

	const sidebar = SidebarPart.useSidebar();
	const shown = $derived(sidebar.isMobile ? sidebar.openMobile : sidebar.open);

	onMount(() => {
		if (takeEarlyPress('sidebar')) sidebar.toggle();
	});
	/** 휴대폰의 편집·비교 머리줄은 경로와 단추로 이미 차 있고, 테마 오류 단추도 한 자리를 쓴다. 그때는 사이드바의 허브 정보에서 본다 */
	const crowded = $derived(inDeck || reviewing || themeErrors.length > 0);
	// 좁은 화면에서는 사이드바가 닫혀 있어 새 답의 수가 보이지 않는다
	const news = $derived(sidebar.isMobile && !shown && unread > 0);
</script>

<!-- 작업 공간 메뉴를 머리줄 안에 그리므로 본문에 붙는 어느 줄(편집기의 도구 줄은 z-10)보다 위에 둔다 -->
<!-- 여닫기 단추의 아이콘이 사이드바 머리의 아이콘과 같은 세로줄에, 오른쪽 끝이 본문의 좌우 여백(px-page)에 선다 -->
<!-- 실험이면 바탕이 사이드바와 같은 회색이다. 라이브로 알고 실험을 고치거나 그 반대로 하지 않게, 어느 화면에서나 머리줄만 보고 가린다 -->
<header class="sticky top-0 z-20 flex h-bar shrink-0 items-center gap-2 max-[374px]:gap-1 border-b pr-page pl-2 {workspace === null ? 'bg-background' : 'bg-sidebar'}">
	<Button
		variant="ghost"
		size="icon"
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
	{#if inDeck || reviewing}
		<Breadcrumb.Root aria-label="현재 경로" class="min-w-0 sm:pl-1">
			<Breadcrumb.List class="flex-nowrap whitespace-nowrap max-[359px]:gap-1">
				<Breadcrumb.Item class="shrink-0">
					<Breadcrumb.Link class="touch-target"
						href={workspace ? resolve(`/(hub)/w/[name]/decks${inDeck ? decks : ''}`, { name: workspace.name }) : resolve(`/(hub)/(live)/decks${decks}`)}>
						{inDeck ? '덱 목록' : '덱'}
					</Breadcrumb.Link>
				</Breadcrumb.Item>
				<Breadcrumb.Separator />
				{#if reviewing && workspace && path}
					<Breadcrumb.Item class="min-w-0">
						<Breadcrumb.Link class="touch-target flex min-w-0 items-center gap-1" title={path.title}
							href={query ? resolve(`/(hub)/w/[name]/decks/[id]/edit?${query}`, { name: workspace.name, id: path.id })
								: resolve('/(hub)/w/[name]/decks/[id]/edit', { name: workspace.name, id: path.id })}>
							<span class="hidden min-w-0 truncate sm:block">{path.title}</span>
							<span class="shrink-0">{path.slide ? path.slide.number + '번 편집' : '덱 편집'}</span>
						</Breadcrumb.Link>
					</Breadcrumb.Item>
					<Breadcrumb.Separator />
				{/if}
				<Breadcrumb.Item class="min-w-0 sm:shrink-0">
					<h1 class="truncate" {title}>
						<Breadcrumb.Page>
							{#if reviewing}
								<span class="max-sm:sr-only">{title}</span><span class="sm:hidden" aria-hidden="true">비교</span>
							{:else}
								{title}
							{/if}
						</Breadcrumb.Page>
					</h1>
				</Breadcrumb.Item>
			</Breadcrumb.List>
		</Breadcrumb.Root>
	{:else}
		<h1 class="min-w-0 truncate pl-1 text-base font-semibold" {title}>{title}</h1>
	{/if}
	<!-- 휴대폰에서 테마 오류 단추까지 서면 경로가 잘리지 않게 단추 사이를 줄인다 -->
	<div class={['ml-auto flex shrink-0 items-center gap-2', themeErrors.length > 0 && 'max-sm:gap-1']}>
		{#if notice !== null}
			{const problem = $derived(notice.tone === 'problem')}
			<Button variant="outline" onclick={oninfo}
				class="touch-target {problem ? 'border-warning/30 bg-warning/5 text-warning hover:text-warning' : ''} {crowded ? 'max-sm:hidden' : ''}">
				{#if problem}<TriangleAlertIcon aria-hidden="true" />{:else}<CircleArrowUpIcon aria-hidden="true" />{/if}
				<span class="max-sm:sr-only">{notice.text}</span>
			</Button>
		{/if}
		<RecentRemovals />
		{#if workspace === null}
			<SyncStatus {openEvents} {reviewAction} {onreview} {onfallback}
				onresolve={(name) => { conflict = name; experiment = 'manage'; }} />
		{/if}
		<WorkspaceMenu {workspace} bind:mode={experiment} bind:chosen={conflict} />
		<ThemeErrors errors={themeErrors} />
	</div>
	<OpeningLine />
</header>
