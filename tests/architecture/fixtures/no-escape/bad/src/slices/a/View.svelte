<script lang="ts">
	let { value }: { value: unknown } = $props();
	const text = value as string;
</script>

<p>{text}</p>
