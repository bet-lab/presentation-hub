<!-- 이 덱에서 보관한 최종본의 수. 누르면 최종본 목록을 이 덱의 것만으로 걸러 연다. 없으면 아무것도 그리지 않는다. -->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { DeckQuery, QUERY_VIEW } from './list-view.values.ts';

	let { id, count, bare = false }: {
		id: string;
		count: number;
		/** 표의 칸에서는 머리글이 이름을 대신한다 */
		bare?: boolean;
	} = $props();
</script>

{#if count > 0}
	<a
		href={resolve(`/(hub)/(live)/decks/finals?${new URLSearchParams({ [QUERY_VIEW]: DeckQuery.exactly(id) })}`)}
		aria-label={`최종본 ${count}개`}
		class="rounded-xs underline decoration-border underline-offset-4 outline-none tabular-nums hover:decoration-current focus-visible:ring-2 focus-visible:ring-ring"
		data-testid="deck-finals">{bare ? count : `최종본 ${count}개`}</a>
{/if}
