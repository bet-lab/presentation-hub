<!-- 다른 작업 공간에서는 편집기와 구독을 새로 만든다. 세대나 물음만 바뀌면 유지한다. -->
<script lang="ts">
	import type { Component, Snippet } from 'svelte';
	import LibraryScreen from './LibraryScreen.svelte';
	import { keepDrafts } from './drafts.client.ts';
	import { openEvents } from './shared-events.client.ts';
	import type { Group, Readers, Statement, StatementPatch } from './browser.client.ts';

	let { Requests, workspace, ...props }: {
		Requests: Component<{ workspace: string | null; query: string; keepDrafts: typeof keepDrafts; openEvents: typeof openEvents; children: Snippet<[Snippet<[{ item: string; piece?: string } | { set: string }, boolean | null, import('./pictures.client.ts').RequestStill | undefined]>, Snippet<[readonly Group[] | null, string | undefined]>]> }>;
		workspace: string | null;
		api: string; eventsUrl: string; generation: { id: string | null; scenes: string[] } | null; pending: boolean;
		query: string; move: (search: '' | `?${string}`) => Promise<void>; refresh: () => Promise<void>;
		readers: Readers;
		GroupView: Component<{ groups: readonly Group[]; group: Group | undefined; toggle: (id: string) => void; copy: (id: string) => void; children?: Snippet }>;
		Row: Component<{
			item: Statement; draft: StatementPatch | null; editable: boolean; locked: boolean;
			change: (patch: StatementPatch | null) => void; save: () => void; children: Snippet;
		}>;
	} = $props();
</script>

<Requests {workspace} {keepDrafts} {openEvents} query={props.query}>
	{#snippet children(requests, add)}
		{#key props.api}
			<LibraryScreen {...props} {requests} {add} />
		{/key}
	{/snippet}
</Requests>
