<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { progress, canvas }: SceneInput = $props();

	// 진행도가 커질수록 글이 길어진다. 진행도 0 에서는 한 줄이라 상자에 들고, 0.5 와 1 에서는 여러 줄이 되어 상자를 넘친다
	const label = $derived('넘치는 글 '.repeat(1 + Math.round(progress * 8)).trim());
</script>

<!-- 상자가 진행도에 따라 오른쪽으로 밀려 나간다. 진행도 0 에서는 캔버스 안이고, 0.5 와 1 에서는 오른쪽 끝(1280)을 넘는다.
     글 상자는 크기가 고정이라 글이 길어지면 넘친다. 그려 보는 검사가 둘 다 canvas-overflow 로 잡는다 -->
<article class="board" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<div class="box" style:left="{800 + Math.round(progress * 400)}px"></div>
	<p class="label">{label}</p>
</article>

<style>
	.board {
		position: relative;
		box-sizing: border-box;
		background: #f4efe6;
	}

	.box {
		position: absolute;
		top: 240px;
		width: 400px;
		height: 160px;
		background: #e63946;
	}

	.label {
		position: absolute;
		left: 64px;
		top: 64px;
		width: 240px;
		height: 44px;
		margin: 0;
		font-size: 28px;
		line-height: 44px;
		color: #1d3557;
	}
</style>
