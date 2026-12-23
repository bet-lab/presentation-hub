<!-- 작업 공간을 바꿀 때만 원본·입력·구독을 새로 만든다. -->
<script lang="ts">
	import type { Component, ComponentProps, Snippet } from 'svelte';
	import AssetScreen from './AssetScreen.svelte';
	import { keepDrafts } from './drafts.client.ts';
	import { openEvents } from './shared-events.client.ts';

	type Screen = ComponentProps<typeof AssetScreen>;
	let { Requests, workspace, ...props }: Omit<Screen, 'requests'> & {
		workspace: string | null;
		Requests: Component<{ workspace: string | null; query: string; keepDrafts: typeof keepDrafts; openEvents: typeof openEvents; children: Snippet<[Screen['requests']]> }>;
	} = $props();
</script>

<Requests {workspace} {keepDrafts} {openEvents} query={props.search}>
	{#snippet children(requests)}
		{#key props.api}
			<AssetScreen {...props} {requests} />
		{/key}
	{/snippet}
</Requests>
