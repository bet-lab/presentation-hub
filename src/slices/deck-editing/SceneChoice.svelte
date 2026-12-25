<script lang="ts">
	import { createDraggable } from '@dnd-kit/svelte';
	import GripVertical from '@lucide/svelte/icons/grip-vertical';
	import type { Snippet } from 'svelte';
	import { dragSensors } from './drag.client.ts';

	let { id, disabled, choose, children }: {
		id: string; disabled: boolean; choose(): void; children: Snippet;
	} = $props();
	const drag = createDraggable({
		sensors: dragSensors,
		get id() { return 'scene:' + id; },
		get disabled() { return disabled; }
	});
</script>

<button type="button" class="flex w-full cursor-grab items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:ring-2"
	data-scene-id={id} tabindex="0" {disabled} onclick={choose} {@attach drag.attach}>
	<GripVertical size={14} aria-hidden="true" class="shrink-0 touch-none text-muted-foreground" />
	{@render children()}
</button>
