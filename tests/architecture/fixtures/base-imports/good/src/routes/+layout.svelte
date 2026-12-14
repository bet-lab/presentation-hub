<script lang="ts">
	import '$hub-ui/styles/hub.css';
	import Frame from '$hub-ui/parts/Frame.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<Frame>{@render children()}</Frame>
