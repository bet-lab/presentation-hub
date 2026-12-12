<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas }: SceneInput = $props();

	const title = $derived(typeof props.title === 'string' ? props.title : '');
</script>

<!-- 논리 캔버스 px 로 그린다. 실제 화면 배율은 무대가 맞춘다 -->
<div class="title" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h1>{title}</h1>
</div>

<style>
	.title {
		display: grid;
		place-items: center;
	}

	h1 {
		margin: 0;
		font-size: 72px;
	}
</style>
