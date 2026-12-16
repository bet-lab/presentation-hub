<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas }: SceneInput = $props();
</script>

<!-- 줄 높이를 정하지 않은(normal) 48px 글자 한 줄을 50px 상자에 넣고 넘치는 것을 잘라 낸다. 글꼴이 정한 줄은 50px 보다 높아
     글자의 아래쪽이 보이지 않는다. 그려 보는 검사가 canvas-overflow 로 잡는다 -->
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
		height: 50px;
		overflow: hidden;
		font-size: 48px;
		color: #1d3557;
	}
</style>
