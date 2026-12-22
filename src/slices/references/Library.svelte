<!-- 다른 작업 공간에서는 편집기와 구독을 새로 만든다. 세대나 물음만 바뀌면 유지한다. -->
<script lang="ts">
	import type { Component, Snippet } from 'svelte';
	import LibraryScreen from './LibraryScreen.svelte';
	import type { Group, Readers, Statement, StatementPatch } from './browser.client.ts';

	let props: {
		api: string; eventsUrl: string; generation: { id: string | null; scenes: string[] } | null; pending: boolean;
		query: string; move: (search: '' | `?${string}`) => Promise<void>; refresh: () => Promise<void>;
		readers: Readers; requests: Snippet<[{ item: string; piece?: string } | { set: string }, boolean]>;
		GroupView: Component<{ group: Group; active: boolean; toggle: () => void; copy: () => void }>;
		Row: Component<{
			item: Statement; draft: StatementPatch | null; editable: boolean; locked: boolean;
			change: (patch: StatementPatch | null) => void; save: () => void; children: Snippet;
		}>;
	} = $props();
</script>

{#key props.api}
	<LibraryScreen {...props} />
{/key}
