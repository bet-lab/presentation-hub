<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas }: SceneInput = $props();

	const title = $derived(typeof props.title === 'string' ? props.title : '');
</script>

<!-- 논리 캔버스 px 로 그린다. 실제 화면 배율은 무대가 맞춘다 -->
<article class="card" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h2>{title}</h2>
</article>

<style>
	.card {
		box-sizing: border-box;
		padding: 64px;
	}

	h2 {
		margin: 0;
		font-size: 56px;
	}
</style>
