<script module lang="ts">
	type Rect = { x: number; y: number; width: number; height: number };
	/** handles는 하나만 고른 때 크기를 바꾸는 손잡이를 보일지, area는 둘러 고르는 네모다 */
	export type LayoutTool = { picks: number[]; grid: boolean; handles: boolean; area: Rect | null; scale: number; serial: number };
</script>

<script lang="ts">
	import type { Props } from './scene.ts';

	let { tool, boxes }: { tool: LayoutTool; boxes: Props['boxes'] } = $props();
	const picked = $derived(tool.picks.map((index) => ({ index, box: boxes[index] })));
</script>

{#if tool.grid}
	<div aria-hidden="true" class="grid" data-layout-grid></div>
{/if}
{#each picked as { index, box } (index)}
	<div
		aria-hidden="true"
		class="selection"
		data-layout-selection={index}
		data-layout-serial={tool.serial}
		style:left="{box.x}px"
		style:top="{box.y}px"
		style:width="{box.width}px"
		style:height="{box.height}px"
		style:transform="rotate({box.rotation}deg)"
		style:outline-width="{2 / tool.scale}px"
	>
		{#if tool.handles}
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
		{/if}
	</div>
{/each}
{#if tool.area}
	<div
		aria-hidden="true"
		class="area"
		data-layout-area
		style:left="{tool.area.x}px"
		style:top="{tool.area.y}px"
		style:width="{tool.area.width}px"
		style:height="{tool.area.height}px"
		style:outline-width="{1 / tool.scale}px"
	></div>
{/if}

<style>
	.selection, .grid, .handle, .area {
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

	.area {
		outline: dashed var(--color-accent);
		background: color-mix(in srgb, var(--color-accent) 8%, transparent);
	}

	.handle {
		background: var(--color-slide-bg);
		border: solid var(--color-accent);
	}
</style>
