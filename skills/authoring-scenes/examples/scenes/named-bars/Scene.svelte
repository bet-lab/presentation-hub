<script lang="ts">
	import { drawObject, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas, progress }: SceneInput = $props();

	const title = $derived(typeof props.title === 'string' ? props.title : '');
	const labels = $derived(Array.isArray(props.labels) ? props.labels.map((label) => (typeof label === 'string' ? label : '')) : []);
	const values = $derived(Array.isArray(props.values) ? props.values.map((value) => (typeof value === 'number' ? value : 0)) : []);

	let picture: HTMLCanvasElement | null = $state(null);

	// The size of the drawing in canvas pixels. CSS fits it to the space under the title.
	const [WIDTH, HEIGHT] = [2400, 1000];

	$effect(() => {
		const context = picture?.getContext('2d');
		if (!picture || !context) return;
		const theme = getComputedStyle(picture);
		const [band, most] = [WIDTH / values.length, Math.max(...values)];
		context.clearRect(0, 0, WIDTH, HEIGHT);
		for (const [i, value] of values.entries()) {
			const tall = (HEIGHT * value) / most;
			const bar = [band * (i + 0.2), HEIGHT - tall, band * 0.6, tall] as const;
			// Wrap everything that makes up one bar. The number stays with the bar, and `from` is where the deck keeps its value.
			drawObject(context, { name: 'bar', id: i + 1, data: { label: labels[i] ?? '', value }, from: `/values/${i}` }, () => {
				context.fillStyle = theme.getPropertyValue('--color-accent-muted');
				context.fillRect(...bar);
				if (value < most) return;
				// The tallest bar turns to the accent color as progress increases.
				context.globalAlpha = Math.min(1, progress * 2);
				context.fillStyle = theme.getPropertyValue('--color-accent');
				context.fillRect(...bar);
				context.globalAlpha = 1;
			});
		}
	});
</script>

<section style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h2>{title}</h2>
	<canvas bind:this={picture} width={WIDTH} height={HEIGHT}></canvas>
	<ol style:grid-template-columns="repeat({values.length}, 1fr)">
		{#each values as value, i (i)}
			<!-- Text needs no name. This one only says where its number is kept. -->
			<li><strong data-object-from="/values/{i}">{value}</strong>{labels[i] ?? ''}</li>
		{/each}
	</ol>
</section>

<style>
	section {
		box-sizing: border-box;
		display: grid;
		grid-template-rows: auto minmax(0, 1fr) auto;
		padding: var(--layout-title-top) var(--layout-margin-right) var(--layout-margin-bottom) var(--layout-margin-left);
	}

	h2 {
		justify-self: var(--layout-title-align);
		max-width: var(--layout-title-max-width);
		margin: 0 0 var(--layout-title-gap);
		font-family: var(--font-heading);
		font-size: var(--font-title-large);
		line-height: var(--leading-title-content);
	}

	canvas {
		width: 100%;
		height: 100%;
	}

	ol {
		display: grid;
		margin: var(--spacing-3) 0 0;
		padding: 0;
		list-style: none;
		text-align: center;
		color: var(--color-text-secondary);
	}

	strong {
		display: block;
		font-size: var(--font-subtitle);
		color: var(--color-text-primary);
	}
</style>
