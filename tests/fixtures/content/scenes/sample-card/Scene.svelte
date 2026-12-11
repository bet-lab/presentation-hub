<script lang="ts">
	import { MEDIA_REF, useMedia, type MediaRef, type SceneComponentProps } from '@presentation-hub/scene-kit';
	import * as v from 'valibot';

	let { props, move, ready }: SceneComponentProps = $props();
	const resolve = useMedia();

	// 바깥 장면이 맨 이름(valibot)을 허브에서 푸는지 보려고 제목을 valibot 으로 읽는다.
	const title = $derived(v.parse(v.string(), props.title ?? ''));
	const image = $derived(typeof props.image === 'string' && MEDIA_REF.test(props.image) ? (props.image as MediaRef) : null);

	$effect(() => ready(move));
</script>

<article class="card" data-media-src={image ? resolve(image) : ''}>
	<p class="marker">SAMPLE-CARD-MARKER</p>
	<h2>{title}</h2>
</article>

<style>
	.card {
		box-sizing: border-box;
		width: 1280px;
		height: 100%;
		padding: 64px;
	}

	.marker {
		margin: 0 0 24px;
		font-size: 16px;
	}

	h2 {
		margin: 0;
		font-size: 56px;
	}
</style>
