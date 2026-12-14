<script lang="ts">
	import { onMount } from 'svelte';

	onMount(() => {
		const source = new EventSource('/events');
		return () => source.close();
	});
</script>

<p>feed</p>
