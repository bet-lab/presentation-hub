<script lang="ts">
	let { open }: { open: boolean } = $props();
</script>

<section class={open ? 'open' : 'closed'}></section>
