<!-- 작업 공간을 떠날 때만 구독과 편집기의 수명을 끝낸다. -->
<script lang="ts" generics="Book extends Directory">
	import type { Component, Snippet } from 'svelte';
	import ThemeCompare from './ThemeCompare.svelte';
	import type { Directory, PageProps } from './comparison.svelte.ts';

	type Screen = PageProps<Book>;
	let { Requests, workspace, ...props }: Omit<Screen, 'requests'> & {
		workspace: string | null;
		Requests: Component<{ workspace: string | null; query: string; keepDrafts: Screen['keepDrafts']; openEvents: Screen['openEvents']; children: Snippet<[Screen['requests']]> }>;
	} = $props();
</script>

<Requests {workspace} keepDrafts={props.keepDrafts} openEvents={props.openEvents} query={props.query}>
	{#snippet children(requests)}
		{#key props.eventsUrl}
			<ThemeCompare {...props} {requests} {workspace} />
		{/key}
	{/snippet}
</Requests>
