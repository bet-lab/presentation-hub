<script lang="ts">
	let { data } = $props();
</script>

{#each data.items as item (item)}<p>{item}</p>{/each}
