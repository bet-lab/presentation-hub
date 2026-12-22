<script lang="ts">
	import { Separator } from "$hub-ui/ui/separator/index.js";
	import { cn } from "$hub-ui/cn.js";
	import type { Separator as SeparatorPrimitive } from "bits-ui";

	let {
		ref = $bindable(null),
		class: className,
		...restProps
	}: SeparatorPrimitive.RootProps = $props();
</script>

<Separator
	bind:ref
	data-slot="select-separator"
	class={cn("bg-border/50 -mx-1 my-1 h-px pointer-events-none", className)}
	{...restProps}
/>
