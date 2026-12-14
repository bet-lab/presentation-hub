<script lang="ts">
	import Panel from './Panel.svelte';

	let { items, onpick }: { items: readonly string[]; onpick: (item: string) => void } = $props();
	const sizes = [1, 2] as const;
</script>

{#each items as item (item)}
	<button onclick={() => onpick(item)} data-size={sizes[0]}>{item}</button>
{/each}
<Panel props={{ size: sizes[1], label: 'x' }} />
