<!--
	허브 틀(허브 화면 계획 6.1절). 허브 화면의 레이아웃이 한 번 싣는다. 사이드바와 머리줄을 그리고, 페이지 화면은 본문 자리에만 그린다.
	지금 세대의 값(테마 오류, 장면)은 레이아웃이 넘긴다. 머리줄이 테마 오류를, 명령 팔레트가 장면 묶음을 그린다.
	작업 공간 화면이면 레이아웃이 그 작업 공간도 넘긴다. 머리줄이 그 이름을 보이고, 사이드바와 명령 팔레트의 주소는 그 작업 공간 안을 가리킨다.
	작업 공간 화면에서는 화면 안의 어떤 링크도 포인터를 올리는 것만으로 서버 데이터를 미리 읽지 않는다(라이브 화면은 올리면 미리 읽는다).
	명령 팔레트와 단축키 표를 열고, 단축키 표(shortcuts.values.ts)의 틀 단축키를 듣는다(ShellKeys). 링크와 이동은 경로 이름을 resolve() 에 넣어 짓고, 지금 페이지는 page.route.id 로 가린다.
-->
<script lang="ts">
	import { onMount, untrack, type Snippet } from 'svelte';
	import { afterNavigate, refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import * as SidebarPart from '$hub-ui/ui/sidebar/index.ts';
	import CommandPalette from './CommandPalette.svelte';
	import { shareCatalogViews } from './catalog-views.svelte.ts';
	import Header from './Header.svelte';
	import { stopEarlyPresses } from './early-press.client.ts';
	import HubInfo from './HubInfo.svelte';
	import { watchHubBuild } from './hub-build.svelte.ts';
	import { releaseName } from './hub-build.client.ts';
	import { choosingAt, editingAt, pageAt, titleAt } from './pages.values.ts';
	import ShortcutTable from './ShortcutTable.svelte';
	import ShellKeys from './ShellKeys.svelte';
	import { CHOOSE_SHORTCUTS, EDIT_SHORTCUTS, ModifierKeyLabel, shortcutsOf } from './shortcuts.values.ts';
	import Sidebar from './Sidebar.svelte';
	import { shareReviewPath } from './review-path.svelte.ts';
	import { shareEditor } from './editor-commands.svelte.ts';
	import type { ExperimentMode } from './experiment.wire.ts';
	import { shareGeneration } from './first-generation.svelte.ts';
	import { shellActions } from './palette-actions.svelte.ts';
	import { paletteScenesOf, type LayoutGeneration } from './shell-generation.wire.ts';
	import type { ShellSettingsJson } from './shell-settings.wire.ts';
	import type { ShellWorkspaceJson } from './shell-workspace.wire.ts';
	import { createSidebarOpen } from './sidebar-open.svelte.ts';
	import { SidebarWidth } from './sidebar-width.values.ts';
	import WriteReview from './WriteReview.svelte';
	import { shareWriteState } from './write-state.client.ts';

	let {
		openEvents,
		settings,
		generation,
		workspace,
		unread = 0,
		children
	}: {
		openEvents?: (url: string) => import('./editor-entry.client.ts').Events;
		/** 서버가 쿠키에서 읽은 사이드바의 펼침과 너비 */
		settings: ShellSettingsJson;
		/** 지금 세대의 테마 오류와 장면. 페이지 화면이 새 세대 알림에 레이아웃을 다시 읽으면 새로워진다 */
		generation: LayoutGeneration;
		/** 작업 공간 화면이면 그 작업 공간, 라이브 화면이면 null 이다. 작업 공간 화면에서는 틀 안의 링크가 모두 그 작업 공간 안을 가리킨다 */
		workspace: ShellWorkspaceJson | null;
		/** 아직 보지 않은 답이 온 요청의 수 */
		unread?: number;
		children: Snippet;
	} = $props();

	const editor = shareEditor();
	const path = shareReviewPath(() => { experiment = 'manage'; });
	const catalog = shareCatalogViews(() => workspace?.name);
	/** 열려던 것이 없으면 어느 페이지에도 있지 않다 */
	const lost = $derived(page.status === 404);
	const current = $derived(lost ? null : pageAt(page.route.id));
	const choosing = $derived(choosingAt(page.route.id));
	const shortcuts = $derived([...shortcutsOf(current), ...(!editor.active ? [] : choosing ? CHOOSE_SHORTCUTS : EDIT_SHORTCUTS)]);
	const summary = shareGeneration(() => generation);
	const scenes = $derived(summary.current ? paletteScenesOf(summary.current) : []);
	/** 첫 문서가 스스로 받던 세대는 다시 받고, 서버가 뒤에 보내기로 한 세대는 레이아웃을 다시 읽어야 새로 온다 */
	const readScenes = (): void => {
		if ('pending' in generation) void refreshAll();
		else summary.retry();
	};

	let review: WriteReview | undefined = $state();
	let reviewAction = $state<string | null>(null);
	let writeStopped = $state<boolean | null>(null);
	shareWriteState(() => workspace === null ? writeStopped : null, async () => { await review?.reconnect(); });
	let main: HTMLElement | null = $state(null);
	/** 머리줄 바로 다음 자리. 여기서 Tab 을 누르면 본문의 첫 조작부로 간다 */
	let start: HTMLElement | null = $state(null);
	/** 덱 편집 화면인지. 처음부터 없는 덱이거나 실험을 열지 못했으면 편집기가 서지 않는다. 편집하는 동안 없어진 덱은 편집기가 남으므로 그대로 둔다 */
	const editing = $derived(editingAt(page.route.id) && (editor.active || (!page.error && !page.data.missing)));
	const sidebar = untrack(() => createSidebarOpen(settings, () => editing));
	let width = $state(untrack(() => SidebarWidth.clamped(settings.width)));
	let resizing = $state(false);
	/** 화면을 옮겨 폭이 달라지는 동안. 사이드바는 움직이지 않고 그 화면의 폭으로 바로 선다 */
	let moving = $state(false);
	let paletteOpen = $state(false);
	let tableOpen = $state(false);
	let infoOpen = $state(false);
	const build = watchHubBuild({ build: resolve('/api/hub/build'), update: resolve('/api/hub/update') });
	const release = $derived(build.running && releaseName(build.running));
	const openInfo = (): void => {
		infoOpen = true;
		void build.ask();
	};
	/** 머리줄의 메뉴가 여는 실험 창. 팔레트의 「새 실험」도 이것으로 연다 */
	let experiment = $state<ExperimentMode | null>(null);
	const actions = $derived(shellActions({ workspace, routeId: page.route.id, newExperiment: () => (experiment = 'create') }));
	// 수정자 글자는 브라우저가 알리는 플랫폼 이름으로 정하므로 하이드레이션 뒤에 안다
	let modifier = $state<ModifierKeyLabel | null>(null);

	// 처음 실릴 때와 화면을 옮길 때마다 돈다
	afterNavigate(() => void build.returned());
	// 틀 안의 부품이 모두 실린 뒤에 돈다
	onMount(() => {
		stopEarlyPresses();
		modifier = ModifierKeyLabel.forPlatform(navigator.platform);
	});

	$effect.pre(() => {
		void editing;
		moving = true;
	});
	$effect(() => {
		// 달라진 폭을 움직임 없이 먼저 셈하게 한 뒤에 움직임을 돌려준다
		if (moving && main?.offsetWidth !== undefined) moving = false;
	});

	// 작업 공간 화면에서는 어떤 링크도 포인터를 올리는 것만으로 서버 데이터를 미리 읽지 않는다. 미리 읽기는 그 작업 공간을 열어
	// 감시 한도에서 다른 탭의 감시를 밀어낸다. 링크마다 달지 않고 문서의 body 에 한 번 달아 앞으로 생길 링크와 틀 밖에 그려지는 층
	// (좁은 화면의 사이드바 시트 같은 것)도 물려받게 한다. 라이브 화면으로 가면 원래 값으로 돌린다
	const PRELOAD_DATA = 'data-sveltekit-preload-data';
	$effect(() => {
		if (workspace === null) return;
		const body = document.body;
		const before = body.getAttribute(PRELOAD_DATA);
		body.setAttribute(PRELOAD_DATA, 'false');
		return () => {
			if (before === null) body.removeAttribute(PRELOAD_DATA);
			else body.setAttribute(PRELOAD_DATA, before);
		};
	});
</script>

<svelte:window onfocus={() => void build.returned()} />
<svelte:document onvisibilitychange={() => void build.returned()} />

<!-- 끄는 동안과 화면을 옮길 때에는 사이드바의 너비 움직임을 끈다. 손잡이가 포인터를 바로 따르고, 새 화면은 처음부터 제 폭으로 선다 -->
<SidebarPart.Provider
	bind:open={sidebar.current}
	style="--sidebar-width: {width.px}px; --sidebar-width-icon: var(--spacing-sidebar-icon);"
	class={resizing || moving ? '**:data-[slot=sidebar-container]:transition-none **:data-[slot=sidebar-gap]:transition-none' : ''}
>
	<!-- 문서의 첫 초점이다. 키보드로 왔을 때만 보인다 -->
	<a href="#content" onclick={(event) => { event.preventDefault(); start?.focus(); }}
		class="sr-only focus-visible:not-sr-only focus-visible:fixed focus-visible:top-1 focus-visible:left-2 focus-visible:z-30 focus-visible:flex focus-visible:h-8 focus-visible:items-center focus-visible:rounded-md focus-visible:border focus-visible:bg-background focus-visible:px-3 focus-visible:font-medium focus-visible:outline-2 focus-visible:outline-ring">
		본문으로 건너뛰기
	</a>
	<ShellKeys {current} bind:paletteOpen bind:tableOpen />
	<Sidebar {current} {workspace} {modifier} {unread} bind:width bind:resizing {release} onfind={() => (paletteOpen = true)} oninfo={openInfo} />
	<SidebarPart.Inset bind:ref={main} tabindex={-1} class="min-w-0">
		<Header {openEvents} decks={catalog.decks} path={page.route.id === '/(hub)/w/[name]/changes' && !lost ? path.place : undefined} title={lost ? '없는 화면' : editor.active && !choosing ? '덱 편집' : titleAt(page.route.id)} {workspace} {unread} themeErrors={summary.current?.themeErrors ?? []} {reviewAction} notice={build.outdated ? { text: '새 버전', tone: 'news' } : build.update?.alert ?? null} oninfo={openInfo} onreview={() => void review?.openFromSync()} onfallback={() => main?.focus()} bind:experiment />
		<span id="content" bind:this={start} tabindex="-1" class="sr-only">본문</span>
		{#if workspace === null}
			<WriteReview bind:this={review} bind:reviewAction bind:stopped={writeStopped}
				showDisabled={page.route.id === '/(hub)/(live)/decks'} focusMain={() => main?.focus()} />
		{/if}
		{@render children()}
		<CommandPalette bind:open={paletteOpen} {actions} {scenes} {workspace} onscenes={readScenes}
			sceneList={summary.current ? 'ready' : summary.pending ? 'loading' : 'failed'} />
	</SidebarPart.Inset>
</SidebarPart.Provider>

<ShortcutTable bind:open={tableOpen} {shortcuts} {modifier} />
<HubInfo bind:open={infoOpen} {build} />
