<!--
	허브 틀(허브 화면 계획 6.1절). 허브 화면의 레이아웃이 한 번 싣는다. 사이드바와 머리줄을 그리고, 페이지 화면은 본문 자리에만 그린다.
	지금 세대의 값(테마 오류, 장면)은 레이아웃이 넘긴다. 머리줄이 테마 오류를, 명령 팔레트가 장면 묶음을 그린다.
	작업 공간 화면이면 레이아웃이 그 작업 공간도 넘긴다. 머리줄이 그 이름을 보이고, 사이드바와 명령 팔레트의 주소는 그 작업 공간 안을 가리킨다.
	작업 공간 화면에서는 화면 안의 어떤 링크도 포인터를 올리는 것만으로 서버 데이터를 미리 읽지 않는다(라이브 화면은 올리면 미리 읽는다).
	명령 팔레트와 단축키 표를 열고, 단축키 표(shortcuts.values.ts)의 틀 단축키를 듣는다(ShellKeys). 링크와 이동은 경로 이름을 resolve() 에 넣어 짓고, 지금 페이지는 page.route.id 로 가린다.
-->
<script lang="ts">
	import { onMount, untrack, type Snippet } from 'svelte';
	import { page } from '$app/state';
	import * as SidebarPart from '$hub-ui/ui/sidebar/index.ts';
	import CommandPalette from './CommandPalette.svelte';
	import Header from './Header.svelte';
	import { choosingAt, editingAt, pageAt, titleAt } from './pages.values.ts';
	import ShortcutTable from './ShortcutTable.svelte';
	import ShellKeys from './ShellKeys.svelte';
	import { CHOOSE_SHORTCUTS, EDIT_SHORTCUTS, ModifierKeyLabel, shortcutsOf } from './shortcuts.values.ts';
	import Sidebar from './Sidebar.svelte';
	import { shareEditor } from './editor-commands.svelte.ts';
	import { shareGeneration } from './first-generation.svelte.ts';
	import { paletteScenesOf, type LayoutGeneration } from './shell-generation.wire.ts';
	import type { ShellSettingsJson } from './shell-settings.wire.ts';
	import type { ShellWorkspaceJson } from './shell-workspace.wire.ts';
	import { createSidebarOpen } from './sidebar-open.svelte.ts';
	import { SidebarWidth } from './sidebar-width.values.ts';
	import WriteReview from './WriteReview.svelte';
	import { shareWriteState } from './write-state.client.ts';

	let {
		settings,
		generation,
		workspace,
		children
	}: {
		/** 서버가 쿠키에서 읽은 사이드바의 펼침과 너비 */
		settings: ShellSettingsJson;
		/** 지금 세대의 테마 오류와 장면. 페이지 화면이 새 세대 알림에 레이아웃을 다시 읽으면 새로워진다 */
		generation: LayoutGeneration;
		/** 작업 공간 화면이면 그 작업 공간, 라이브 화면이면 null 이다. 작업 공간 화면에서는 틀 안의 링크가 모두 그 작업 공간 안을 가리킨다 */
		workspace: ShellWorkspaceJson | null;
		children: Snippet;
	} = $props();

	const editor = shareEditor();
	const current = $derived(pageAt(page.route.id));
	const choosing = $derived(choosingAt(page.route.id));
	const shortcuts = $derived([...shortcutsOf(current), ...(!editor.active ? [] : choosing ? CHOOSE_SHORTCUTS : EDIT_SHORTCUTS)]);
	const summary = shareGeneration(() => generation);
	const scenes = $derived(summary.current ? paletteScenesOf(summary.current) : []);

	let review: WriteReview | undefined = $state();
	let reviewAction = $state<string | null>(null);
	let writeStopped = $state<boolean | null>(null);
	shareWriteState(() => workspace === null ? writeStopped : null);
	let main: HTMLElement | null = $state(null);
	const editing = $derived(editingAt(page.route.id));
	const sidebar = untrack(() => createSidebarOpen(settings, () => editing));
	let width = $state(untrack(() => SidebarWidth.clamped(settings.width)));
	let resizing = $state(false);
	/** 화면을 옮겨 폭이 달라지는 동안. 사이드바는 움직이지 않고 그 화면의 폭으로 바로 선다 */
	let moving = $state(false);
	let paletteOpen = $state(false);
	let tableOpen = $state(false);
	// 수정자 글자는 브라우저가 알리는 플랫폼 이름으로 정하므로 하이드레이션 뒤에 안다
	let modifier = $state<ModifierKeyLabel | null>(null);

	onMount(() => {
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

<!-- 끄는 동안과 화면을 옮길 때에는 사이드바의 너비 움직임을 끈다. 손잡이가 포인터를 바로 따르고, 새 화면은 처음부터 제 폭으로 선다 -->
<SidebarPart.Provider
	bind:open={sidebar.current}
	style="--sidebar-width: {width.px}px; --sidebar-width-icon: var(--spacing-sidebar-icon);"
	class={resizing || moving ? '**:data-[slot=sidebar-container]:transition-none **:data-[slot=sidebar-gap]:transition-none' : ''}
>
	<ShellKeys {current} bind:paletteOpen bind:tableOpen />
	<Sidebar {current} {workspace} {modifier} bind:width bind:resizing onfind={() => (paletteOpen = true)} />
	<SidebarPart.Inset bind:ref={main} tabindex={-1} class="min-w-0">
		<Header title={editor.active && !choosing ? '덱 편집' : titleAt(page.route.id)} {workspace} themeErrors={summary.current?.themeErrors ?? []} {reviewAction} onreview={() => void review?.openFromSync()} onfallback={() => main?.focus()} />
		{#if workspace === null}
			<WriteReview bind:this={review} bind:reviewAction bind:stopped={writeStopped} focusMain={() => main?.focus()} />
		{/if}
		{@render children()}
		<CommandPalette bind:open={paletteOpen} {scenes} {workspace} />
	</SidebarPart.Inset>
</SidebarPart.Provider>

<ShortcutTable bind:open={tableOpen} {shortcuts} {modifier} />
