<!--
	허브 틀. 사이드바, 본문 자리, 명령 팔레트, 단축키 표를 한 번 싣는다. 페이지는 본문 자리에 PageHeader 와 제 내용을 그린다.
	사이드바의 폭은 theme.css 의 밀도 값(--spacing-sidebar, --spacing-sidebar-icon)을 따른다. 사이드바는 앱 바탕에 놓인다.
-->
<script lang="ts">
	import { untrack, type Snippet } from 'svelte';
	import * as Sidebar from '$hub-ui/ui/sidebar/index.ts';
	import CommandPalette from './CommandPalette.svelte';
	import HubSidebar from './HubSidebar.svelte';
	import ShortcutTable from './ShortcutTable.svelte';
	import { shortcutOf } from './shortcuts.ts';

	let {
		decks,
		sidebarOpen,
		children
	}: {
		/** 명령 팔레트에 올릴 덱 */
		decks: readonly { id: string; title: string }[];
		/** 기억해 둔 사이드바의 펼침 */
		sidebarOpen: boolean;
		children: Snippet;
	} = $props();

	let open = $state(untrack(() => sidebarOpen));
	let paletteOpen = $state(false);
	let shortcutsOpen = $state(false);

	const onkeydown = (event: KeyboardEvent): void => {
		const hit = shortcutOf(event, paletteOpen || shortcutsOpen || document.querySelector('[role="dialog"]') !== null);
		if (hit === null) return;
		event.preventDefault();
		if (hit === 'palette') {
			shortcutsOpen = false;
			paletteOpen = !paletteOpen;
		} else {
			shortcutsOpen = true;
		}
	};
</script>

<svelte:window {onkeydown} />

<!--
	앱 바탕 위에 본문 판 하나가 틈을 두고 뜬다. 판의 높이는 화면에 묶이고, 긴 페이지는 판 안에서 흐른다.
	그래서 판의 둥근 모서리와 틈이 페이지를 내려도 그대로 보인다.
-->
<Sidebar.Provider bind:open class="h-svh" style="--sidebar-width: var(--spacing-sidebar); --sidebar-width-icon: var(--spacing-sidebar-icon);">
	<HubSidebar onfind={() => (paletteOpen = true)} />
	<Sidebar.Inset
		class="min-h-0 min-w-0 overflow-y-auto ring-foreground/5 md:ring-1 md:peer-data-[variant=inset]:rounded-xl dark:ring-foreground/10"
	>
		{@render children()}
	</Sidebar.Inset>
</Sidebar.Provider>

<CommandPalette bind:open={paletteOpen} {decks} />
<ShortcutTable bind:open={shortcutsOpen} />
