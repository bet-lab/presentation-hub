<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, progress, canvas }: SceneInput = $props();

	const title = $derived(typeof props.title === 'string' ? props.title : '');
</script>

<!-- 논리 캔버스 px 로 그린다. 바늘은 @keyframes 로 늘 돌고(계속 도는 움직임), 조각은 @keyframes 로 1.5초에 한 번 내려오며 끝난 뒤
     효과를 남기지 않는다(들어오는 움직임). 상자는 호버하면 transition 으로 30초에 걸쳐 돈다(상호작용 움직임). 아래 띠의 폭만
     진행도의 함수다 -->
<article class="board" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h2>{title}</h2>
	<div class="dial">
		<div class="hand" data-motion="spin"></div>
	</div>
	<div class="chip" data-motion="enter"></div>
	<div class="box" data-motion="hover"></div>
	<div class="bar" style:width="{Math.round(progress * 800)}px"></div>
</article>

<style>
	.board {
		position: relative;
		box-sizing: border-box;
		padding: 64px;
	}

	h2 {
		margin: 0;
		font-size: 48px;
	}

	.dial {
		position: absolute;
		left: 160px;
		top: 200px;
		width: 280px;
		height: 280px;
		box-sizing: border-box;
		border: 6px solid #1d3557;
		border-radius: 50%;
	}

	.hand {
		position: absolute;
		left: 131px;
		top: 24px;
		width: 6px;
		height: 110px;
		background: #e63946;
		transform-origin: 3px 110px;
		animation: spin 4s linear infinite;
	}

	@keyframes spin {
		from {
			rotate: 0deg;
		}

		to {
			rotate: 360deg;
		}
	}

	.chip {
		position: absolute;
		left: 520px;
		top: 280px;
		width: 120px;
		height: 120px;
		background: #f4a261;
		animation: enter 1.5s linear;
	}

	@keyframes enter {
		from {
			translate: 0 -120px;
			opacity: 0.2;
		}

		to {
			translate: 0 0;
			opacity: 1;
		}
	}

	.box {
		position: absolute;
		left: 720px;
		top: 220px;
		width: 240px;
		height: 240px;
		background: #457b9d;
		transition: rotate 30s linear;
	}

	.box:hover {
		rotate: 90deg;
	}

	.bar {
		position: absolute;
		left: 64px;
		bottom: 64px;
		height: 24px;
		background: #2a9d8f;
	}
</style>
