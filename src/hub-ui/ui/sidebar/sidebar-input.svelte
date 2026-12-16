<script lang="ts">
	import { Input } from "$hub-ui/ui/input/index.js";
	import { cn } from "$hub-ui/cn.js";
	import type { ComponentProps } from "svelte";

	let {
		ref = $bindable(null),
		value = $bindable(""),
		class: className,
		...restProps
	}: ComponentProps<typeof Input> = $props();
</script>

<Input
	bind:ref
	bind:value
	data-slot="sidebar-input"
	data-sidebar="input"
	class={cn("bg-muted/20 dark:bg-muted/30 border-input h-8 w-full", className)}
	{...restProps}
/>
