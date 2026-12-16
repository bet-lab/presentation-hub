<!--
	명령 팔레트. 페이지와 덱을 한곳에서 찾는다. 덱 페이지를 고르면 덱 목록으로, 덱을 고르면 그 덱의 편집기로 간다.
	화면이 없는 페이지는 고르면 팔레트만 닫힌다.
-->
<script lang="ts">
	import GalleryVerticalEndIcon from '@lucide/svelte/icons/gallery-vertical-end';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import * as Command from '$hub-ui/ui/command/index.ts';
	import { PAGES, type HubPage } from './pages.ts';

	let {
		open = $bindable(false),
		decks
	}: {
		open?: boolean;
		decks: readonly { id: string; title: string }[];
	} = $props();

	// 팔레트의 줄은 본문 크기이고, 가리킨 줄은 메뉴와 같은 칠(--accent)이다
	const ITEM =
		'py-1.5 text-sm data-selected:bg-accent data-selected:text-accent-foreground data-selected:*:[svg]:text-accent-foreground';

	const go = (href: HubPage['href']): void => {
		open = false;
		if (href !== null) void goto(resolve(href));
	};
	const edit = (id: string): void => {
		open = false;
		void goto(resolve('/(hub)/decks/[id]/edit', { id }));
	};
</script>

<Command.Dialog bind:open title="명령 팔레트" description="페이지와 덱을 찾습니다." class="shadow-lg ring-foreground/25 sm:max-w-lg">
	<Command.Input placeholder="페이지나 덱 찾기" class="text-sm md:text-sm" />
	<Command.List>
		<Command.Empty class="text-sm">찾는 것이 없습니다.</Command.Empty>
		<Command.Group heading="페이지">
			{#each PAGES as item (item.id)}
				<Command.Item value={`page ${item.label}`} keywords={[item.label]} onSelect={() => go(item.href)} class={ITEM}>
					<item.icon />
					<span>{item.label}</span>
				</Command.Item>
			{/each}
		</Command.Group>
		<Command.Group heading="덱">
			{#each decks as deck (deck.id)}
				<Command.Item value={`deck ${deck.id}`} keywords={[deck.title, deck.id]} onSelect={() => edit(deck.id)} class={ITEM}>
					<GalleryVerticalEndIcon />
					<span class="min-w-0 flex-1 truncate">{deck.title}</span>
					<span class="shrink-0 font-mono text-xs text-muted-foreground group-data-selected/command-item:text-accent-foreground/75">{deck.id}</span>
				</Command.Item>
			{/each}
		</Command.Group>
	</Command.List>
</Command.Dialog>
