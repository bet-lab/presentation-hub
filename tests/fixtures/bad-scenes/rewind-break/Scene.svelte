<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { progress, canvas }: SceneInput = $props();

	// 지나온 가장 큰 진행도를 붙들고 있다. 한 번 늘어난 띠는 진행도가 돌아가도 줄지 않아, 되감은 화면이 처음 닿았을 때와 다르다.
	// 그려 보는 검사가 rewind-mismatch 로 잡는다
	let peak = 0;
	const reached = $derived.by(() => {
		peak = Math.max(peak, progress);
		return peak;
	});
</script>

<article class="board" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<div class="bar" style:width="{120 + Math.round(reached * 800)}px"></div>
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
