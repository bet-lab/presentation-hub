<script lang="ts">
	let { data } = $props();
</script>

{#await data.scenes then scenes}<p>{scenes}</p>{/await}
