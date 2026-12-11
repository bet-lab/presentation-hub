<script lang="ts">
	import type { SceneComponentProps } from '@presentation-hub/scene-kit';

	let { props, move, ready }: SceneComponentProps = $props();

	const title = $derived(typeof props.title === 'string' ? props.title : '');

	$effect(() => ready(move));
</script>

<div class="title">
	<h1>{title}</h1>
</div>

<style>
	.title {
		display: grid;
		place-items: center;
		width: 1280px;
		height: 100%;
	}

	h1 {
		margin: 0;
		font-size: 72px;
	}
</style>
