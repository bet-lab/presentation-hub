<script lang="ts">
	let { value, open }: { value: unknown; open: boolean | undefined } = $props();
</script>

<p>{value as string}</p>
<p class:on={open!}>x</p>
{#if open}{@const label = value as any}<p>{label}</p>{/if}
