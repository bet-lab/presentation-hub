<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, progress, canvas }: SceneInput = $props();

	// Check prop types before rendering missing values as empty content.
	const title = $derived(typeof props.title === 'string' ? props.title : '');
	const steps = $derived(Array.isArray(props.steps) ? props.steps.filter((step) => typeof step === 'string') : []);

	// Reveal each step when the path reaches it.
	// Show the title and first step even at progress zero.
	const clamp = (value: number): number => Math.min(1, Math.max(0, value));
	const shown = (index: number): number => (steps.length <= 1 ? 1 : clamp((progress * (steps.length - 1) - index + 1) * 2));
</script>

<!-- Use logical canvas pixels. The stage scales the scene to fit. -->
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
