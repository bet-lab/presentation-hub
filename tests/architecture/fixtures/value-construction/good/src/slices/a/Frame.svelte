<script lang="ts">
	import { Size, type Width } from './size.values.ts';

	let { width, height }: { width: Width; height: Width } = $props();
	const size = new Size(width, height);
</script>

<p>{size.width.raw}</p>
