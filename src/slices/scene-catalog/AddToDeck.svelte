<!-- 보고 있는 슬라이드를 넣을 덱을 제목으로 고르고, 그 덱의 편집기로 보낸다. 편집기가 덱의 끝에 넣는다. -->
<script lang="ts">
	import CheckIcon from '@lucide/svelte/icons/check';
	import PresentationIcon from '@lucide/svelte/icons/presentation';
	import SearchIcon from '@lucide/svelte/icons/search';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import * as InputGroup from '$hub-ui/ui/input-group/index.ts';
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
	const terms = $derived(search.normalize().toLowerCase().trim().split(/\s+/).filter(Boolean));
	const matches = $derived((decks.list ?? []).filter(({ id, name }) => {
		const title = (name + ' ' + id).normalize().toLowerCase();
		return terms.every((term) => title.includes(term));
	}));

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
			<Dialog.Content class={Dialog.STEADY + ' min-w-0 grid-cols-1 grid-rows-[auto_auto_minmax(0,1fr)] gap-3 sm:max-w-lg'}>
				<Dialog.Header class="min-w-0 text-left">
					<Dialog.Title>슬라이드를 넣을 덱</Dialog.Title>
					<Dialog.Description class="wrap-anywhere">
						<span class="line-clamp-1 font-medium text-foreground" title={scene.name}>{scene.name}</span>
						덱을 골라 미리 본 뒤 ‘덱 끝에 넣기’로 추가하세요.
					</Dialog.Description>
				</Dialog.Header>
				<InputGroup.Root class="[@media(hover:none)]:h-11">
					<InputGroup.Addon><SearchIcon /></InputGroup.Addon>
					<InputGroup.Input type="search" placeholder="덱 제목이나 ID로 검색" aria-label="덱 검색" bind:value={search}
						onkeydown={(event) => { if (!event.isComposing && event.key === 'Enter' && matches.length === 1) choose(matches[0].id); }} />
				</InputGroup.Root>
				<div class="min-h-0 overflow-y-auto overscroll-contain border-t pt-1">
					{#each matches as item (item.id)}
						<button type="button" class="flex min-h-11 w-full items-center gap-3 rounded-md px-2 py-2.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-pressed:bg-selected/10"
							data-pick-deck={item.id} aria-pressed={chosen?.id === item.id} onclick={() => choose(item.id)}>
							<span class="grid size-9 shrink-0 place-items-center rounded-md border bg-background text-muted-foreground"><PresentationIcon class="size-4" aria-hidden="true" /></span>
							<span class="grid min-w-0 flex-1 gap-0.5">
								<span class="line-clamp-2 text-sm font-medium wrap-anywhere" title={item.name}>{item.name}</span>
								<span class="truncate text-2xs text-muted-foreground">{item.ratio} · {item.id}</span>
								{#if item.scenes.includes(scene.id)}<span class="text-2xs font-medium text-selected">이 컴포넌트 사용 중</span>{/if}
							</span>
							{#if chosen?.id === item.id}<CheckIcon class="size-4 shrink-0 text-selected" aria-hidden="true" />{/if}
						</button>
					{:else}
						<p role="status" class="py-6 text-center text-sm text-muted-foreground">일치하는 덱이 없습니다.</p>
					{/each}
				</div>
			</Dialog.Content>
		</Dialog.Root>
		{#if chosen}
			<Button href={insertAddress(pages.edit(chosen.id), scene.id)}><PlusIcon aria-hidden="true" />덱 끝에 넣기</Button>
		{/if}
	{/if}
</div>
