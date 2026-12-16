<script lang="ts">
	import Editor from '../../../screens/Editor.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>{data.view.deck.title} · 발표 허브</title>
</svelte:head>

<Editor view={data.view} />
