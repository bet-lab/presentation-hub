<!-- 보고 있는 장면을 넣을 덱을 제목으로 고르고, 그 덱의 편집기로 간다. 넣는 일은 편집기가 한다. -->
<script lang="ts">
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { SceneView, ScreenSceneJson } from './catalog.wire.ts';
	import type { DeckChoices } from './deck-choices.svelte.ts';
	import { insertAddress, type DeckPages } from './deck-choices.wire.ts';

	let { scene, view, pages, decks }: {
		scene: ScreenSceneJson;
		/** 고른 덱을 주소에 두어 편집기에서 돌아와도 그대로 고른다 */
		view: SceneView;
		pages: DeckPages;
		decks: DeckChoices;
	} = $props();

	const DECK_VIEW = 'deck';
	const id = $props.id();
	const chosen = $derived(decks.list?.find((deck) => deck.id === view.get(DECK_VIEW)) ?? (decks.list?.length === 1 ? decks.list[0] : undefined));
</script>

<div class="flex min-w-0 flex-wrap items-center justify-end gap-x-field gap-y-0.5 max-sm:w-full [@media(hover:none)]:[&_[data-slot=button]]:min-h-11">
	{#if decks.failed && !decks.list}
		<p role="status" class="text-muted-foreground">덱 목록을 불러오지 못했습니다.</p>
		<Button variant="outline" onclick={() => decks.retry()}>다시 불러오기</Button>
	{:else if decks.list?.length === 0}
		<p class="text-muted-foreground">아직 덱이 없습니다.</p>
	{:else}
		<NativeSelect id={`${id}-deck`} aria-label="장면을 넣을 덱" class="w-52 max-sm:flex-1" value={chosen?.id ?? ''} disabled={!decks.list}
			onchange={(event) => void view.set(DECK_VIEW, event.currentTarget.value, { shallow: true })}>
			{#if !chosen}<option value="">덱 선택</option>{/if}
			{#each decks.list ?? [] as deck (deck.id)}<option value={deck.id}>{deck.name}</option>{/each}
		</NativeSelect>
		<Button variant="outline" disabled={!chosen} href={chosen && insertAddress(pages.edit(chosen.id), scene.id)}>덱에 넣기</Button>
		{#if chosen}<p class="basis-full text-right text-2xs text-muted-foreground max-sm:text-left">편집기에서 ‘장면 넣기’를 누르고 이 장면을 고르세요.</p>{/if}
	{/if}
</div>
