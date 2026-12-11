<script lang="ts">
	// 구운 장면을 차례로 그린다. 데이터 객체를 그대로 장면의 props 로 넘긴다.
	import { scenes } from 'virtual:bake-scenes';
	import { createBakedMediaResolver, type BakedMediaPayload } from '#lib/engine/baked-media.ts';
	import SceneView from '#lib/engine/SceneView.svelte';
	import { provideMedia, type Canvas } from '#lib/scene-kit/index.ts';

	let { data, media, jsText }: { data: unknown; media: BakedMediaPayload; jsText: string } = $props();

	const CANVAS: Canvas = { w: 1280, h: 720 };
	const WIDTH = 640;

	// 장면 아래 트리에 매체 해석기를 건다. 구운 파일의 매체 표는 바뀌지 않으므로 해석기도 하나다.
	const resolve = $derived(createBakedMediaResolver(media.table, { videoAs: media.videoAs }));
	provideMedia((ref) => resolve(ref));

	const sceneProps = $derived(typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {});
	const title = $derived(typeof sceneProps.title === 'string' ? sceneProps.title : '');
</script>

<main>
	<h1>{title}</h1>
	<p class="probe-js">{jsText}</p>
	<p class="probe-css"></p>
	{#each scenes as entry (entry.id)}
		<SceneView {entry} props={sceneProps} progress={0} time={0} seed={0} mode="present" canvas={CANVAS} width={WIDTH} />
	{/each}
</main>

<style>
	main {
		padding: 32px;
	}
</style>
