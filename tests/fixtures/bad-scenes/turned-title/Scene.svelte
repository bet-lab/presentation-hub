<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas }: SceneInput = $props();
</script>

<!-- 세로축 이름표처럼 90° 돌린 제목. 줄 높이를 정하지 않은(normal) 48px 글자 한 줄을 32px 상자에 넣고 넘치는 것을 잘라 낸다.
     돌려도 상자 안에서는 글자의 아래쪽이 잘린다. 그려 보는 검사가 canvas-overflow 로 잡는다 -->
<article class="board" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<div class="title">세로로 돌린 축 이름</div>
</article>

<style>
	.board {
		position: relative;
		box-sizing: border-box;
		background: #f4efe6;
	}

	.title {
		position: absolute;
		top: 320px;
		left: 400px;
		width: 480px;
		height: 32px;
		overflow: hidden;
		font-size: 48px;
		color: #1d3557;
		transform: rotate(90deg);
	}
</style>
