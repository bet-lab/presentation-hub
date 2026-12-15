<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, progress, canvas }: SceneInput = $props();

	const title = $derived(typeof props.title === 'string' ? props.title : '');
	// 다섯 칸 가운데 진행도만큼 채운 칸의 수
	const filled = $derived(Math.round(progress * 5));
</script>

<!-- 논리 캔버스 px 로 그린다. 막대의 길이와 채운 칸은 진행도만으로 정해지는 부분이라 data-progress-part 를 단다. 제목은 진행도와 무관하다 -->
<article class="card" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h2>{title}</h2>
	<div class="track">
		<div class="bar" data-progress-part="bar" style:width="{progress * 100}%"></div>
	</div>
	<ol class="cells" data-progress-part="cells">
		{#each [0, 1, 2, 3, 4] as cell (cell)}
			<li class:on={cell < filled}></li>
		{/each}
	</ol>
</article>

<style>
	.card {
		box-sizing: border-box;
		padding: 64px;
	}

	h2 {
		margin: 0 0 48px;
		font-size: 56px;
	}

	.track {
		height: 32px;
		background: #e5e7eb;
	}

	.bar {
		height: 100%;
		background: #1d3557;
	}

	.cells {
		display: flex;
		gap: 16px;
		margin: 32px 0 0;
		padding: 0;
		list-style: none;
	}

	.cells li {
		width: 64px;
		height: 64px;
		background: #e5e7eb;
	}

	.cells li.on {
		background: #1d3557;
	}
</style>
