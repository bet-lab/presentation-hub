<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { canvas }: SceneInput = $props();
</script>

<!-- 논리 캔버스 px 로 그린다. 막대는 @keyframes 로 1.5초에 한 번 오르고 끝 상태에 머문다(끝이 있는 움직임) -->
<article class="board" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<div class="bar" data-motion="rise"></div>
</article>

<style>
	.board {
		position: relative;
		box-sizing: border-box;
	}

	.bar {
		position: absolute;
		left: 160px;
		bottom: 120px;
		width: 120px;
		height: 480px;
		background: #e63946;
		transform-origin: 50% 100%;
		animation: rise 1.5s linear forwards;
	}

	@keyframes rise {
		from {
			scale: 1 0.1;
		}

		to {
			scale: 1 1;
		}
	}
</style>
