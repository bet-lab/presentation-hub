<!-- 라이브의 덱 목록과 최종본 목록을 오가는 링크. 지금 목록은 회색 칠로 보인다. -->
<script lang="ts">
	import { resolve } from '$app/paths';

	let { now }: { now: 'decks' | 'finals' } = $props();

	/** 손가락으로 누르는 화면에서는 보이는 칠을 두고 닿는 자리만 넓힌다 */
	const TAB = 'relative after:absolute after:inset-x-0 after:-inset-y-2 after:content-[\'\'] flex h-7 items-center rounded-md px-2 whitespace-nowrap text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-[current=page]:bg-accent aria-[current=page]:font-semibold aria-[current=page]:text-accent-foreground';
</script>

<nav aria-label="덱과 최종본" class="flex shrink-0 items-center gap-0.5" data-testid="deck-tabs">
	<a href={resolve('/(hub)/(live)/decks')} aria-current={now === 'decks' ? 'page' : undefined} class={TAB}>덱</a>
	<a href={resolve('/(hub)/(live)/decks/finals')} aria-current={now === 'finals' ? 'page' : undefined} class={TAB}>최종본</a>
</nav>
