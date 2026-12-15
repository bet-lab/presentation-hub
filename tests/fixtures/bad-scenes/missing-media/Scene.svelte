<script lang="ts">
	import { mediaUrl, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas }: SceneInput = $props();

	const image = $derived(typeof props.image === 'string' ? mediaUrl(props.image) : '');
</script>

<!-- 장면 자체는 멀쩡하다. 미리보기(preview.json)가 매체 폴더에 없는 그림을 가리킨다. 그려 보는 검사가 그리기 전에
     preview-media-missing 으로 잡는다 -->
<figure class="card" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<img src={image} alt="" width="240" height="240" />
</figure>

<style>
	.card {
		margin: 0;
		display: grid;
		place-content: center;
	}
</style>
