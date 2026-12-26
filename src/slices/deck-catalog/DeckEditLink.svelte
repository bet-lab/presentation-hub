<!-- 그림은 제목과 같은 곳으로 가므로 키보드와 읽기 프로그램에는 제목만 드러낸다. -->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { deckName, shownBake, type DeckListJson } from './list.wire.ts';

	let { deck, workspace, hint, picture = false }: {
		deck: DeckListJson['decks'][number];
		workspace?: string;
		/** 제목의 도움말. 없으면 제목이다 */
		hint?: string;
		picture?: boolean;
	} = $props();
	const name = $derived(deckName(deck));
</script>

<a
	href={workspace === undefined ? resolve('/(hub)/(live)/decks/[id]/edit', { id: deck.id })
		: resolve('/(hub)/w/[name]/decks/[id]/edit', { name: workspace, id: deck.id })}
	tabindex={picture ? -1 : undefined}
	aria-hidden={picture ? 'true' : undefined}
	title={picture ? undefined : hint ?? name}
	aria-describedby={!picture && shownBake(deck) ? 'bake-' + deck.id : undefined}
	class={picture ? 'absolute inset-0' : 'touch-target -mx-1 block min-w-0 flex-1 rounded-xs px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring'}
	data-testid={picture ? undefined : 'deck-edit'}>{#if !picture}<span class="line-clamp-2 text-pretty wrap-anywhere">{name}</span>{/if}</a>
