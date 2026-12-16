<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas }: SceneInput = $props();
</script>

<!-- 폭 없는 자리표(.pin)에 붙인 이름표가 한 줄로 이어져 오른쪽 끝(1280)을 넘는다. 이름표는 글 속의 인라인 조각이라 세로 자리는
     재지 않지만 가로 자리는 잰다. 그려 보는 검사가 canvas-overflow 로 잡는다 -->
<article class="board" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<div class="pin"><span class="name">오른쪽 끝에 붙인 긴 이름표</span></div>
</article>

<style>
	.board {
		position: relative;
		box-sizing: border-box;
		background: #f4efe6;
	}

	.pin {
		position: absolute;
		top: 320px;
		left: 1180px;
		width: 0;
		font-size: 28px;
		line-height: 40px;
		white-space: nowrap;
	}

	.name {
		color: #1d3557;
	}
</style>
