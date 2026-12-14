<script lang="ts">
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { load } from './load.client.ts';

	onMount(() => load());
</script>

<p>{page.url}</p>
