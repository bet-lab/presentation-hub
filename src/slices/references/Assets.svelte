<!-- 작업 공간을 바꿀 때만 원본·입력·구독을 새로 만든다. -->
<script lang="ts">
	import type { Component, ComponentProps, Snippet } from 'svelte';
	import AssetScreen from './AssetScreen.svelte';

	type Screen = ComponentProps<typeof AssetScreen>;
	let { Requests, workspace, ...props }: Omit<Screen, 'requests'> & {
		workspace: string | null;
		Requests: Component<{ workspace: string | null; query: string; children: Snippet<[Screen['requests']]> }>;
	} = $props();
</script>

<Requests {workspace} query={props.search}>
	{#snippet children(requests)}
		{#key props.api}
			<AssetScreen {...props} {requests} />
		{/key}
	{/snippet}
</Requests>
