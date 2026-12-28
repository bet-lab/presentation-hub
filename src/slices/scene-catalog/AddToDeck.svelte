<!-- 보고 있는 슬라이드를 넣을 덱을 제목으로 고르고, 그 덱의 편집기로 보낸다. 편집기가 덱의 끝에 넣는다. -->
<script lang="ts">
	import PlusIcon from '@lucide/svelte/icons/plus';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { SceneView, ScreenSceneJson } from './catalog.wire.ts';
	import type { DeckChoices } from './deck-choices.svelte.ts';
	import { DECK_VIEW, insertAddress, type DeckChoice, type DeckPages } from './deck-choices.wire.ts';

	let { scene, view, pages, decks, chosen }: {
		scene: ScreenSceneJson;
		/** 고른 덱을 주소에 두어 편집기에서 돌아와도 그대로 고른다 */
		view: SceneView;
		pages: DeckPages;
		decks: DeckChoices;
		chosen: DeckChoice | undefined;
	} = $props();

	let open = $state(false);
	let search = $state('');
	const query = $derived(search.trim().toLowerCase());
	const matches = $derived((decks.list ?? []).filter(({ id, name }) => (name + ' ' + id).toLowerCase().includes(query)));

	function choose(id: string) {
		void view.set(DECK_VIEW, id, { shallow: true });
		open = false;
	}
</script>

<div class="flex min-w-0 flex-wrap items-center justify-end gap-x-field gap-y-0.5 max-sm:w-full [@media(hover:none)]:[&_[data-slot=button]]:min-h-11">
	{#if decks.failed && !decks.list}
		<p role="status" class="text-muted-foreground">덱 목록을 불러오지 못했습니다.</p>
		<Button variant="outline" onclick={() => decks.retry()}>다시 불러오기</Button>
	{:else if decks.list?.length === 0}
		<p class="text-muted-foreground">아직 덱이 없습니다.</p>
	{:else}
		<Dialog.Root bind:open={() => open, (next) => { open = next; search = ''; }}>
			<Dialog.Trigger class="inline-flex h-8 max-w-44 min-w-0 items-center gap-1 rounded-md border px-2 text-xs font-medium hover:bg-muted [@media(hover:none)]:min-h-11"
				disabled={!decks.list} data-deck-picker title={chosen?.name ?? '덱에 넣기'}>
				{#if chosen}
					<span class="truncate">{chosen.name}</span><span class="shrink-0 text-selected">변경</span>
				{:else}
					<PlusIcon class="size-4" aria-hidden="true" />덱에 넣기
				{/if}
			</Dialog.Trigger>
			<Dialog.Content class="min-w-0">
				<Dialog.Header>
					<Dialog.Title>슬라이드를 넣을 덱</Dialog.Title>
					<Dialog.Description>덱을 고르면 테마와 비율을 미리 봅니다. ‘덱 끝에 넣기’를 눌러야 추가됩니다.</Dialog.Description>
				</Dialog.Header>
				<Input type="search" placeholder="덱 제목이나 ID로 검색" aria-label="덱 검색" bind:value={search}
					onkeydown={(event) => { if (!event.isComposing && event.key === 'Enter' && matches.length === 1) choose(matches[0].id); }} />
				<div class="grid max-h-[50dvh] min-w-0 gap-1 overflow-y-auto">
					{#each matches as item (item.id)}
						<button type="button" class="grid min-h-11 min-w-0 gap-1 rounded-md px-3 py-2 text-left text-sm hover:bg-muted aria-pressed:bg-accent"
							data-pick-deck={item.id} aria-pressed={chosen?.id === item.id} onclick={() => choose(item.id)}>
							<span class="wrap-anywhere">{item.name}</span>
							<span class="text-xs wrap-anywhere text-muted-foreground">{item.id}{item.scenes.includes(scene.id) ? ' · 이 슬라이드 사용 중' : ''}</span>
						</button>
					{:else}
						<p role="status" class="py-4 text-center text-sm">일치하는 덱이 없습니다.</p>
					{/each}
				</div>
			</Dialog.Content>
		</Dialog.Root>
		{#if chosen}
			<Button href={insertAddress(pages.edit(chosen.id), scene.id)}><PlusIcon aria-hidden="true" />덱 끝에 넣기</Button>
		{/if}
	{/if}
</div>
