<script lang="ts">
	import type { EditorProps } from './editor.client.ts';
	import EditorDeck from './EditorDeck.svelte';

	let props: EditorProps = $props();
</script>

{#key JSON.stringify([props.workspace, props.id])}
	<EditorDeck {...props} />
{/key}
