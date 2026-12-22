<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, progress, canvas }: SceneInput = $props();

	// Use empty strings for missing or invalid text props.
	const title = $derived(typeof props.title === 'string' ? props.title : '');
	const note = $derived(typeof props.note === 'string' ? props.note : '');

	// Move the title into place and reveal the subtitle as progress increases.
	// Keep the title visible at progress zero for the scene gallery and thumbnails.
	const clamp = (value: number): number => Math.min(1, Math.max(0, value));
	const settle = $derived(clamp(progress * 2));
	const noteIn = $derived(clamp(progress * 2 - 1));
</script>

<!-- Use logical canvas pixels. The stage scales the scene to fit. -->
<section class="hello" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h1 style:transform="translateY({(1 - settle) * 24}px)">{title}</h1>
	<p style:opacity={noteIn}>{note}</p>
</section>

<style>
	.hello {
		box-sizing: border-box;
		display: grid;
		align-content: center;
		gap: 24px;
		padding: 96px;
	}

	h1 {
		margin: 0;
		font-size: 80px;
		line-height: 1.1;
	}

	p {
		margin: 0;
		font-size: 32px;
	}
</style>
