<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	import { fade } from 'svelte/transition';

	let { progress, canvas }: SceneInput = $props();
</script>

<!-- 진행도가 절반을 넘으면 글이 생기고, 생기고 사라질 때 Svelte 의 transition:fade 를 건다. 빌드가 forbidden-api 로 거절한다 -->
<article class="board" style:width="{canvas.width}px" style:height="{canvas.height}px">
	{#if progress >= 0.5}
		<p class="note" data-motion="fade" transition:fade={{ duration: 30000 }}>나타난 글</p>
	{/if}
</article>

<style>
	.board {
		box-sizing: border-box;
		padding: 64px;
	}

	.note {
		margin: 0;
		font-size: 48px;
	}
</style>
