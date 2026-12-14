<script lang="ts">
	let { url }: { url: string } = $props();
</script>

<button onclick={() => import(url)}>Open</button>
