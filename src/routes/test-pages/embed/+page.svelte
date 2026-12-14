<script lang="ts">
	import { EmbedPage } from '../../../slices/scene-catalog/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>덱 무대</title>
</svelte:head>

<EmbedPage page={data.page} />
