<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { progress, canvas }: SceneInput = $props();

	// 0 을 떠나 처음 닿은 진행도를 붙들어 두고, 가운데(진행도 0.5)의 화면에만 쓴다. 가운데를 먼저 지난 문서와, 끝까지 건너뛴 뒤
	// 처음 가운데로 돌아온 문서에서 가운데 화면이 달라진다. 끝과 처음의 화면은 붙든 값을 쓰지 않아 길과 상관없다.
	// 그려 보는 검사가 path-mismatch 로 잡는다
	let first = 0;
	const width = $derived.by(() => {
		if (first === 0 && progress > 0) first = progress;
		return progress === 0.5 ? 120 + Math.round(first * 400) : 120;
	});
</script>

<article class="board" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<div class="bar" style:width="{width}px"></div>
</article>

<style>
	.board {
		position: relative;
		box-sizing: border-box;
		background: #f4efe6;
	}

	.bar {
		position: absolute;
		left: 64px;
		top: 300px;
		height: 48px;
		background: #1d3557;
	}
</style>
