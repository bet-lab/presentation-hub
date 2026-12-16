<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { progress, canvas }: SceneInput = $props();

	// 끝(진행도 1)에 닿을 때마다 하나씩 세고, 끝의 화면에만 그 수만큼 띠를 늘인다. 끝을 처음 밟은 화면은 어느 길로 왔든 같지만,
	// 같은 문서에서 끝을 다시 밟으면 띠가 한 칸 더 길다. 그려 보는 검사가 rewind-mismatch 로 잡는다
	let arrivals = 0;
	let last = 0;
	const width = $derived.by(() => {
		if (progress === 1 && last !== 1) arrivals += 1;
		last = progress;
		return progress === 1 ? 120 + arrivals * 200 : 120;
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
		background: #2a9d8f;
	}
</style>
