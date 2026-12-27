<!-- 보고 있는 슬라이드를 넣을 덱을 제목으로 고르고, 그 덱의 편집기로 보낸다. 편집기가 덱의 끝에 넣는다. -->
<script lang="ts">
	import PlusIcon from '@lucide/svelte/icons/plus';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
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

	const id = $props.id();
</script>

<div class="flex min-w-0 flex-wrap items-center justify-end gap-x-field gap-y-0.5 max-sm:w-full [@media(hover:none)]:[&_[data-slot=button]]:min-h-11">
	{#if decks.failed && !decks.list}
		<p role="status" class="text-muted-foreground">덱 목록을 불러오지 못했습니다.</p>
		<Button variant="outline" onclick={() => decks.retry()}>다시 불러오기</Button>
	{:else if decks.list?.length === 0}
		<p class="text-muted-foreground">아직 덱이 없습니다.</p>
	{:else}
		<NativeSelect id={`${id}-deck`} aria-label="슬라이드를 넣을 덱" class="w-52 max-sm:flex-1" value={chosen?.id ?? ''} disabled={!decks.list}
			onchange={(event) => void view.set(DECK_VIEW, event.currentTarget.value, { shallow: true })}>
			{#if !chosen}<option value="">덱 선택</option>{/if}
			{#each decks.list ?? [] as deck (deck.id)}<option value={deck.id}>{deck.name}</option>{/each}
		</NativeSelect>
		<Button disabled={!chosen} href={chosen && insertAddress(pages.edit(chosen.id), scene.id)}><PlusIcon aria-hidden="true" />덱 끝에 넣기</Button>
	{/if}
</div>
