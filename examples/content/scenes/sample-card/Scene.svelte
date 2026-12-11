<script lang="ts">
	import type { SceneComponentProps } from '@presentation-hub/scene-kit';

	let { props, move, ready }: SceneComponentProps = $props();

	const title = $derived(typeof props.title === 'string' ? props.title : '');

	$effect(() => ready(move));
</script>

<article class="card">
	<h2>{title}</h2>
</article>

<style>
	.card {
		box-sizing: border-box;
		width: 1280px;
		height: 100%;
		padding: 64px;
	}

	h2 {
		margin: 0;
		font-size: 56px;
	}
</style>
