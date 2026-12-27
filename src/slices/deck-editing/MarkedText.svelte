<script lang="ts">
	/** 찾는 말과 맞은 낱말을 칠한 글 */
	import type { Excerpt } from './segment-search.client.ts';

	let { parts }: { parts: Excerpt['parts'] } = $props();
</script>

{#each parts as { text, hit }, at (at)}{#if hit}<mark class="rounded-xs bg-primary/15 text-foreground">{text}</mark>{:else}{text}{/if}{/each}
