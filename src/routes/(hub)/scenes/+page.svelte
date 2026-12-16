<script lang="ts">
	import { SceneList } from '../../../slices/scene-catalog/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>장면 · 발표 허브</title>
</svelte:head>

<SceneList stage={data.stage} />
