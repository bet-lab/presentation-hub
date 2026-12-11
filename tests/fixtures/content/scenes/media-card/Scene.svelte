<script lang="ts">
	import { MEDIA_REF, useMedia, type MediaRef, type SceneComponentProps } from '@presentation-hub/scene-kit';

	let { props, move, ready }: SceneComponentProps = $props();
	const resolve = useMedia();

	const refOf = (value: unknown): MediaRef | null =>
		typeof value === 'string' && MEDIA_REF.test(value) ? (value as MediaRef) : null;
	const image = $derived(refOf(props.image));
	const clip = $derived(refOf(props.clip));

	$effect(() => ready(move));
</script>

<div class="card">
	{#if image}
		<img src={resolve(image)} alt="" width="64" height="64" />
	{/if}
	{#if clip}
		<video src={resolve(clip)} muted playsinline preload="auto"></video>
	{/if}
</div>

<style>
	.card {
		display: flex;
		gap: 32px;
		align-items: center;
		box-sizing: border-box;
		width: 1280px;
		height: 100%;
		padding: 64px;
	}

	video {
		width: 640px;
		height: 360px;
	}
</style>
