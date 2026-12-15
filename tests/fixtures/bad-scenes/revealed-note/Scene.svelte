<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas }: SceneInput = $props();
</script>

<!-- 숨긴 상자(visibility: hidden) 안의 주석을 visibility: visible 로 다시 보이게 했다. 주석이 오른쪽 끝(1280)을 160px 넘는다.
     숨긴 상자는 재지 않지만 다시 보이는 주석은 잰다. 그려 보는 검사가 canvas-overflow 로 잡는다 -->
<article class="board" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h1 class="title">제목</h1>
</article>
<div class="probe">
	<p class="shown">다시 보이는 주석</p>
</div>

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

	.probe {
		position: absolute;
		top: 80px;
		left: 1240px;
		width: 200px;
		visibility: hidden;
	}

	.shown {
		margin: 0;
		font-size: 20px;
		line-height: 48px;
		visibility: visible;
		background: #e63946;
	}
</style>
