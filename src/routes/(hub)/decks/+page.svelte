<script lang="ts">
	import DeckList from '../screens/DeckList.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>덱 · 발표 허브</title>
</svelte:head>

<DeckList list={data.decks} />
