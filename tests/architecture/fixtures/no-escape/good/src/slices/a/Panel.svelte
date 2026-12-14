<script lang="ts">
	let { props }: { props: { size: number; label: string } } = $props();
</script>

<p data-size={props.size}>{props.label}</p>
