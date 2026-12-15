<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas }: SceneInput = $props();
</script>

<!-- 캔버스 크기의 판 옆에 형제로 둔 주석이 오른쪽 끝(1280)을 160px 넘는다. 판 안의 요소가 아니어도 무대가 잘라 보이지 않는다.
     그려 보는 검사가 canvas-overflow 로 잡는다 -->
<article class="board" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h1 class="title">제목</h1>
</article>
<aside class="note">오른쪽 주석</aside>

<style>
	.board {
		position: relative;
		box-sizing: border-box;
		background: #f4efe6;
	}

	.title {
		margin: 0;
		padding: 64px;
		font-size: 48px;
		line-height: 64px;
		color: #1d3557;
	}

	.note {
		position: absolute;
		top: 80px;
		left: 1240px;
		width: 200px;
		height: 48px;
		margin: 0;
		font-size: 20px;
		line-height: 48px;
		background: #e63946;
	}
</style>
