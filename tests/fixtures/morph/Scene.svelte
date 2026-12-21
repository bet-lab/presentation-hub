<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	// 두 색 면의 자리와 크기는 캔버스 장면과 같다. 아래 띠는 기준 시각과 씨앗, 진행도를 그림에 남긴다.
	let { props, time, seed, progress, phase }: SceneInput = $props();
	const right = $derived(props.side === 'right');
</script>

<div class="board" class:right data-phase={phase} data-time={time} data-seed={seed} data-progress={progress}>
	<div data-anchor="heading">궤도</div>
	{#if props.state !== 'partial'}<div data-anchor="mark"></div>{/if}
	<div class="bar" style:left="{seed + Math.round(time * 100)}px" style:width="{60 + progress * 100}px"></div>
	{#if props.state === 'motion'}<div class="orbit"></div>{/if}
</div>

<style>
	.board { position: absolute; inset: 0; background: #102030; }
	.right { background: #304050; }
	.board > div { position: absolute; }
	[data-anchor='heading'] { left: 80px; top: 100px; width: 160px; height: 80px; background: #f02030; color: white; font: 24px sans-serif; }
	.right [data-anchor='heading'] { left: 880px; top: 260px; width: 240px; height: 120px; }
	[data-anchor='mark'] { left: 1040px; top: 500px; width: 80px; height: 80px; background: #20f030; }
	.right [data-anchor='mark'] { left: 240px; top: 420px; width: 120px; }
	.bar { top: 640px; height: 40px; background: white; }
	.orbit { top: 30px; width: 40px; height: 40px; background: orange; animation: drift 4s linear infinite; }
	@keyframes drift {
		from { transform: translateX(0); }
		to { transform: translateX(800px); }
	}
</style>
