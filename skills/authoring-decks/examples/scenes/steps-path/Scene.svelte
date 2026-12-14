<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, progress, canvas }: SceneInput = $props();

	// props 는 꼴을 확인하고 읽는다. 값이 없으면 빈 것으로 그린다
	const title = $derived(typeof props.title === 'string' ? props.title : '');
	const steps = $derived(Array.isArray(props.steps) ? props.steps.filter((step) => typeof step === 'string') : []);

	// 이야기 움직임은 진행도의 함수다. 길은 진행도만큼 그려지고, 단계는 길이 그 자리에 닿으면 나온다.
	// 처음(진행도 0)에도 제목과 첫 단계가 보인다
	const clamp = (value: number): number => Math.min(1, Math.max(0, value));
	const shown = (index: number): number => (steps.length <= 1 ? 1 : clamp((progress * (steps.length - 1) - index + 1) * 2));
</script>

<!-- 논리 캔버스 px 로 그린다. 실제 화면 배율은 무대가 맞춘다 -->
<section class="path" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h1>{title}</h1>
	<div class="track">
		<div class="line" style:width="{progress * 100}%"></div>
	</div>
	<ol>
		{#each steps as step, index (index)}
			<li style:opacity={shown(index)}>{step}</li>
		{/each}
	</ol>
</section>

<style>
	.path {
		box-sizing: border-box;
		display: grid;
		align-content: center;
		gap: 40px;
		padding: 96px;
	}

	h1 {
		margin: 0;
		font-size: 64px;
		line-height: 1.1;
	}

	.track {
		height: 4px;
		background: color-mix(in srgb, currentColor 15%, transparent);
	}

	.line {
		height: 100%;
		background: currentColor;
	}

	ol {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: 1fr;
		gap: 24px;
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: 28px;
	}
</style>
