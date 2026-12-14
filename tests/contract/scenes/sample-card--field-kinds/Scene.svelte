<script lang="ts">
	import { ease, seededRandom, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, progress, seed, canvas }: SceneInput = $props();

	const title = $derived(typeof props.title === 'string' ? props.title : '');
	const accent = $derived(typeof props.accent === 'string' ? props.accent : '--color-accent');
	// 씨앗 난수는 그릴 때마다 seed 에서 새로 만든다
	const offset = $derived(seededRandom(seed)() * 40);
	const shown = $derived(ease('ease-out', progress));
</script>

<section style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h2 style:color="var({accent})" style:opacity={shown} style:transform="translateX({offset}px)">{title}</h2>
</section>

<style>
	section {
		box-sizing: border-box;
		padding: 64px;
	}

	h2 {
		margin: 0;
		font-size: 56px;
	}
</style>
