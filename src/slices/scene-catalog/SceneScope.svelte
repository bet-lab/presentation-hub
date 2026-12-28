<!-- 기본 슬라이드, 재생 가능한 컴포넌트 또는 덱 하나가 쓰는 슬라이드로 목록을 좁힌다. 고른 값은 주소에 있어 덱에 다녀와도 그대로다. -->
<script lang="ts">
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import type { SceneView } from './catalog.wire.ts';
	import type { DeckChoice } from './deck-choices.wire.ts';
	import { BASE_SCOPE, PLAYABLE_SCOPE, USED_SCOPE, UNUSED_SCOPE, deckScope, SCOPE_VIEW } from './scene-search.client.ts';

	let { scope, decks, ready, view, class: className, onchange }: {
		scope: string;
		decks: readonly DeckChoice[];
		ready: boolean;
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

<NativeSelect aria-label="볼 범위" class={className} value={scope} onchange={(event) => void choose(event.currentTarget.value)}>
	<option value="">전체</option>
	<option value={BASE_SCOPE}>템플릿</option>
	<option value={PLAYABLE_SCOPE}>재생 가능한 컴포넌트</option>
	<option value={USED_SCOPE} disabled={!ready}>덱에서 사용 중</option>
	<option value={UNUSED_SCOPE} disabled={!ready}>사용하지 않음</option>
	{#if users.length}
		<optgroup label="덱에서 쓰는 컴포넌트">
			{#each users as deck (deck.id)}<option value={deckScope(deck.id)}>{deck.name}</option>{/each}
		</optgroup>
	{/if}
</NativeSelect>
