<script lang="ts">
	let { data } = $props();
</script>

{#key data.generation}<p>{data.title}</p>{/key}

{#snippet row(name: string)}<li>{name}</li>{/snippet}

<p>{data.title && data.subtitle}</p>
