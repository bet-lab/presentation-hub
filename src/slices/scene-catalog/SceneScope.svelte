<!-- 목록에 볼 장면의 범위. 허브에 든 기본 장면이나 덱 하나가 쓰는 장면만 남긴다. 고른 값은 주소에 있어 덱에 다녀와도 그대로다. -->
<script lang="ts">
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import type { SceneView } from './catalog.wire.ts';
	import type { DeckChoice } from './deck-choices.wire.ts';
	import { BASE_SCOPE, deckScope, SCOPE_VIEW } from './scene-search.client.ts';

	let { scope, decks, view, class: className, onchange }: {
		scope: string;
		decks: readonly DeckChoice[];
		view: SceneView;
		class?: string;
		onchange: () => void;
	} = $props();
	const users = $derived(decks.filter(({ scenes }) => scenes.length));

	async function choose(value: string) {
		await view.set(SCOPE_VIEW, value || null, { shallow: true });
		onchange();
	}
</script>

<NativeSelect aria-label="볼 장면" class={className} value={scope} onchange={(event) => void choose(event.currentTarget.value)}>
	<option value="">전체 장면</option>
	<option value={BASE_SCOPE}>기본 장면</option>
	{#if users.length}
		<optgroup label="덱이 쓰는 장면">
			{#each users as deck (deck.id)}<option value={deckScope(deck.id)}>{deck.name}</option>{/each}
		</optgroup>
	{/if}
</NativeSelect>
