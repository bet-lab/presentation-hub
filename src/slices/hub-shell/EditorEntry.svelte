<!-- 덱을 바꾸거나 다른 사본으로 옮겨 갈 때만 구독과 편집 이력을 새로 시작한다. -->
<script lang="ts" generics="G extends { id: string }, P">
	import EditorHost from './EditorHost.svelte';
	import type { EntryProps } from './editor-commands.svelte.ts';

	let props: EntryProps<G, P> = $props();
</script>

{#key JSON.stringify([props.workspace, props.id])}
	<EditorHost {...props} />
{/key}
