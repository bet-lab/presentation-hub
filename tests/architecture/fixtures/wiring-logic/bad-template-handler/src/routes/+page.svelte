<script lang="ts">
	let { data } = $props();
</script>

<button
	onclick={() => {
		if (data.ready) data.open();
	}}>Open</button
>
