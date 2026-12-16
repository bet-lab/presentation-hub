<!--
	허브 틀(허브 화면 계획 6.1절). 허브 화면의 레이아웃이 한 번 싣는다. 사이드바와 머리줄을 그리고, 페이지 화면은 본문 자리에만 그린다.
	명령 팔레트와 단축키 표를 열고, 단축키 표(shortcuts.values.ts)의 틀 단축키를 듣는다. 사이드바 접기(⌘B·Ctrl+B)는 사이드바 부품이
	스스로 듣는다. 링크와 이동은 경로 이름을 resolve() 에 넣어 짓고, 지금 페이지는 page.route.id 로 가린다.
-->
<script lang="ts">
	import { onMount, untrack, type Snippet } from 'svelte';
	import { page } from '$app/state';
	import * as SidebarPart from '$hub-ui/ui/sidebar/index.ts';
	import CommandPalette from './CommandPalette.svelte';
	import Header from './Header.svelte';
	import { keyEventOf } from './key-press.client.ts';
	import { readKeyPress } from './key-press.wire.ts';
	import { pageAt } from './pages.values.ts';
	import ShortcutTable from './ShortcutTable.svelte';
	import { shortcutFor } from './shortcut.decide.ts';
	import { ModifierKeyLabel, OPEN_PALETTE, OPEN_SHORTCUT_TABLE, shortcutsOf } from './shortcuts.values.ts';
	import Sidebar from './Sidebar.svelte';
	import type { ShellSettingsJson } from './shell-settings.wire.ts';
	import { SidebarWidth } from './sidebar-width.values.ts';

	let {
		settings,
		children
	}: {
		/** 서버가 쿠키에서 읽은 사이드바의 펼침과 너비 */
		settings: ShellSettingsJson;
		children: Snippet;
	} = $props();

	const current = $derived(pageAt(page.route.id));

	let open = $state(untrack(() => settings.open));
	let width = $state(untrack(() => SidebarWidth.clamped(settings.width)));
	let resizing = $state(false);
	let paletteOpen = $state(false);
	let tableOpen = $state(false);
	// 수정자 글자는 브라우저가 알리는 플랫폼 이름으로 정하므로 하이드레이션 뒤에 안다
	let modifier = $state<ModifierKeyLabel | null>(null);

	onMount(() => {
		modifier = ModifierKeyLabel.forPlatform(navigator.platform);
	});

	const onkeydown = (event: KeyboardEvent): void => {
		// 틀이 연 층과 시트는 모두 대화창이다. 열린 동안 한 글자 단축키는 듣지 않는다
		const layerOpen = paletteOpen || tableOpen || document.querySelector('[role="dialog"]') !== null;
		const hit = shortcutFor(readKeyPress(keyEventOf(event, layerOpen)), shortcutsOf(current));
		if (hit === OPEN_PALETTE) {
			event.preventDefault();
			tableOpen = false;
			paletteOpen = !paletteOpen;
		} else if (hit === OPEN_SHORTCUT_TABLE) {
			event.preventDefault();
			tableOpen = true;
		}
	};
</script>

<svelte:window {onkeydown} />

<!-- 끄는 동안에는 사이드바의 너비 움직임을 꺼 손잡이가 포인터를 바로 따른다 -->
<SidebarPart.Provider
	bind:open
	style="--sidebar-width: {width.px}px; --sidebar-width-icon: var(--spacing-sidebar-icon);"
	class={resizing ? '**:data-[slot=sidebar-container]:transition-none **:data-[slot=sidebar-gap]:transition-none' : ''}
>
	<Sidebar {current} {modifier} bind:width bind:resizing onfind={() => (paletteOpen = true)} />
	<SidebarPart.Inset class="min-w-0">
		<Header title={current?.label ?? ''} />
		{@render children()}
	</SidebarPart.Inset>
</SidebarPart.Provider>

<CommandPalette bind:open={paletteOpen} />
<ShortcutTable bind:open={tableOpen} shortcuts={shortcutsOf(current)} {modifier} />
