<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { progress, canvas }: SceneInput = $props();

	// 0 을 떠나 처음 닿은 진행도를 붙들어 두고, 끝(진행도 1)의 화면에만 쓴다. 0.5 를 거쳐 온 끝 화면과 바로 건너뛴 끝 화면이 달라진다.
	// 되감은 화면(0.5, 0)은 붙든 값을 쓰지 않아 처음 닿았을 때와 같다. 그려 보는 검사가 path-mismatch 로 잡는다
	let first = 0;
	const via = $derived.by(() => {
		if (first === 0 && progress > 0) first = progress;
		return progress === 1 ? first : 0;
	});
</script>

<article class="board" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<div class="bar" style:width="{120 + Math.round(progress * 400)}px"></div>
	<div class="mark" style:width="{120 + Math.round(via * 400)}px"></div>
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
		top: 240px;
		height: 48px;
		background: #1d3557;
	}

	.mark {
		position: absolute;
		left: 64px;
		top: 360px;
		height: 48px;
		background: #2a9d8f;
	}
</style>
