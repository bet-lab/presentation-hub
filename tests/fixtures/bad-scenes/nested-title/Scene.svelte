<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas }: SceneInput = $props();
</script>

<!-- 제목의 글이 모두 <strong> 안에 있다. 120px 상자에 한 줄로 두고 넘치는 것을 잘라 내 오른쪽이 보이지 않는다.
     그려 보는 검사가 canvas-overflow 로 잡는다 -->
<article class="board" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h1 class="title"><strong>오른쪽이 잘리는 긴 제목</strong></h1>
</article>

<style>
	.board {
		position: relative;
		box-sizing: border-box;
		padding: 64px;
		background: #f4efe6;
	}

	.title {
		width: 120px;
		margin: 0;
		overflow: hidden;
		font-size: 48px;
		white-space: nowrap;
		color: #1d3557;
	}
</style>
