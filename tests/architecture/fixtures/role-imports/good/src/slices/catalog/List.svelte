<script lang="ts">
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import Button from '../../hub-ui/Button.svelte';
	import { count } from './count.svelte.ts';

	onMount(() => count);
</script>

<Button>{page.url}</Button>
