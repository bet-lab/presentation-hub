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

	// 묶음의 이름은 표의 머리와 같은 작은 라벨이다. 줄의 아이콘은 글보다 한 단 흐리다
	const GROUP =
		'[&_[data-command-group-heading]]:text-3xs [&_[data-command-group-heading]]:font-semibold [&_[data-command-group-heading]]:tracking-wide [&_[data-slot=command-item]>svg]:text-muted-foreground';

	// 가리킨 줄은 고른 것과 같은 회색 칠이다
	const ITEM = 'data-selected:bg-accent';

	const go = (href: HubPage['href']): void => {
		open = false;
		if (href !== null) void goto(resolve(href));
	};
	const edit = (id: string): void => {
		open = false;
		void goto(resolve('/(hub)/decks/[id]/edit', { id }));
	};
</script>

<!-- 뜬 것은 그림자와 선으로 선다. 찾는 칸의 바탕은 대화창과 같은 면이다 -->
<Command.Dialog
	bind:open
	title="명령 팔레트"
	description="페이지와 덱을 찾습니다."
	class="shadow-lg ring-border **:data-[slot=input-group]:bg-transparent sm:max-w-lg"
>
	<Command.Input placeholder="페이지나 덱 찾기" />
	<Command.List>
		<Command.Empty>찾는 것이 없습니다.</Command.Empty>
		<Command.Group heading="페이지" class={GROUP}>
			{#each PAGES as item (item.id)}
				<Command.Item value={`page ${item.label}`} keywords={[item.label]} onSelect={() => go(item.href)} class={ITEM}>
					<item.icon />
					<span>{item.label}</span>
				</Command.Item>
			{/each}
		</Command.Group>
		<Command.Group heading="덱" class={GROUP}>
			{#each decks as deck (deck.id)}
				<Command.Item value={`deck ${deck.id}`} keywords={[deck.title, deck.id]} onSelect={() => edit(deck.id)} class={ITEM}>
					<GalleryVerticalEndIcon />
					<span class="min-w-0 flex-1 truncate">{deck.title}</span>
					<span class="shrink-0 font-mono text-2xs text-muted-foreground">{deck.id}</span>
				</Command.Item>
			{/each}
		</Command.Group>
	</Command.List>
</Command.Dialog>
