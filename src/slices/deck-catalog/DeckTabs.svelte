<!-- 라이브의 덱 목록과 최종본 목록을 오가는 링크. 지금 목록은 회색 칠로 보인다. -->
<script lang="ts">
	import { resolve } from '$app/paths';

	let { now }: { now: 'decks' | 'finals' } = $props();

	const TAB = 'flex h-7 items-center justify-center rounded-md px-2 [@media(hover:none)]:h-11 [@media(hover:none)]:min-w-11 whitespace-nowrap text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-accent aria-[current=page]:font-semibold aria-[current=page]:text-accent-foreground';
</script>

<nav aria-label="덱과 최종본" class="flex shrink-0 items-center gap-0.5" data-testid="deck-tabs">
	<a href={resolve('/(hub)/(live)/decks')} aria-current={now === 'decks' ? 'page' : undefined} class={TAB}>덱</a>
	<a href={resolve('/(hub)/(live)/decks/finals')} aria-current={now === 'finals' ? 'page' : undefined} class={TAB}>최종본</a>
</nav>
