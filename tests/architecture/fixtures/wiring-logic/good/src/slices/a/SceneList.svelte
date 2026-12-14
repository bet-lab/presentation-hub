<script lang="ts">
	let { scenes }: { scenes: string[] } = $props();
</script>

{#each scenes as scene (scene)}
	{#if scene}<p>{scene}</p>{/if}
{/each}
