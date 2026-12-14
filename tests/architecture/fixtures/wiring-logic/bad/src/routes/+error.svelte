<script lang="ts">
	let { data } = $props();
	const label = data.code ? 'error' : 'unknown';
</script>

<p>{label}</p>
