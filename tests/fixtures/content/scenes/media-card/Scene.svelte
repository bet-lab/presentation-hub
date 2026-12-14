<script lang="ts">
	import { mediaUrl, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas }: SceneInput = $props();

	const title = $derived(typeof props.title === 'string' ? props.title : '');
	const image = $derived(typeof props.image === 'string' ? mediaUrl(props.image) : '');
</script>

<figure class="media-card" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<img src={image} alt="" width="240" height="240" />
	<figcaption class="caption">{title}</figcaption>
</figure>

<style>
	.media-card {
		margin: 0;
		display: grid;
		place-content: center;
		justify-items: center;
		gap: 32px;
	}

	.caption {
		font-size: 48px;
		color: rgb(200, 30, 30);
	}
</style>
