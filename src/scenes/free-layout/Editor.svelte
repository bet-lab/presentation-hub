<script module lang="ts">
	export type LayoutTool = { pick: number | null; grid: boolean; scale: number; serial: number };
</script>

<script lang="ts">
	import type { Props } from './scene.ts';

	let { tool, boxes }: { tool: LayoutTool; boxes: Props['boxes'] } = $props();
	const box = $derived(tool.pick === null ? null : boxes[tool.pick]);
</script>

{#if tool.grid}
	<div aria-hidden="true" class="grid" data-layout-grid></div>
{/if}
{#if box}
	<div
		aria-hidden="true"
		class="selection"
		data-layout-selection={tool.pick}
		data-layout-serial={tool.serial}
		style:left="{box.x}px"
		style:top="{box.y}px"
		style:width="{box.width}px"
		style:height="{box.height}px"
		style:transform="rotate({box.rotation}deg)"
		style:outline-width="{2 / tool.scale}px"
	>
		{#each ['nw', 'ne', 'se', 'sw'] as corner (corner)}
			<div
				class="handle"
				data-layout-handle={corner}
				style:left={corner.endsWith('e') ? '100%' : '0'}
				style:top={corner.startsWith('s') ? '100%' : '0'}
				style:margin="{-5 / tool.scale}px"
				style:width="{10 / tool.scale}px"
				style:height="{10 / tool.scale}px"
				style:border-width="{2 / tool.scale}px"
			></div>
		{/each}
	</div>
{/if}

<style>
	.selection, .grid, .handle {
		position: absolute;
		box-sizing: border-box;
		pointer-events: none;
	}

	.grid {
		inset: 0;
		background-image: radial-gradient(circle, var(--color-accent) 1px, transparent 1px);
		background-position: -4px -4px;
		background-size: 8px 8px;
		opacity: 0.45;
	}

	.selection {
		outline: solid var(--color-accent);
	}

	.handle {
		background: var(--color-slide-bg);
		border: solid var(--color-accent);
	}
</style>
