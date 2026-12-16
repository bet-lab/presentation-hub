<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas }: SceneInput = $props();
</script>

<!-- 80px 글자를 48px 줄, 48px 상자에 넣고 넘치는 것을 잘라 낸다. 줄은 상자에 들지만 글자가 줄보다 커서 위아래가 보이지 않는다.
     그려 보는 검사가 canvas-overflow 로 잡는다 -->
<article class="board" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<div class="title">가나다 ABC gj</div>
</article>

<style>
	.board {
		position: relative;
		box-sizing: border-box;
		padding: 64px;
		background: #f4efe6;
	}

	.title {
		height: 48px;
		overflow: hidden;
		font-size: 80px;
		line-height: 48px;
		color: #1d3557;
	}
</style>
