<script module lang="ts">
	type Rect = { x: number; y: number; width: number; height: number };
	/** 끄는 상자가 이웃과 맞은 선이나 같은 간격. at은 그 축에 수직인 자리이거나 간격을 그을 자리다 */
	type Guide = { kind: 'line' | 'gap'; axis: 'x' | 'y'; at: number; low: number; high: number };
	/** handles는 하나만 고른 때 크기를 바꾸는 손잡이를 보일지, area는 둘러 고르는 네모다 */
	export type LayoutTool = { picks: number[]; grid: boolean; handles: boolean; area: Rect | null; guides: Guide[]; scale: number; serial: number };
	/** 무대가 보낸 그대로의 도구. 여럿을 고르기 전의 무대는 고른 상자 하나를 pick에 싣고 나머지 칸을 보내지 않는다 */
	export type SentTool = Pick<LayoutTool, 'grid' | 'scale' | 'serial'> & Partial<LayoutTool> & { pick?: number | null };
	/** 보내지 않은 칸을 채운다. 비워 두면 장면이 그리다 멈춘다 */
	export const whole = ({ pick, picks, handles = true, area = null, guides = [], ...rest }: SentTool): LayoutTool =>
		({ ...rest, picks: picks ?? (typeof pick === 'number' ? [pick] : []), handles, area, guides });
</script>

<script lang="ts">
	import type { Props } from './scene.ts';

	let { tool, boxes }: { tool: LayoutTool; boxes: Props['boxes'] } = $props();
	const thin = $derived(1 / tool.scale);
	/** 선은 가늘게 긋고, 간격은 양 끝에 눈금이 달린 띠로 잰다 */
	function strip({ kind, axis, at, low, high }: Guide) {
		const line = kind === 'line', breadth = line ? thin : 9 * thin;
		const along = { at: low, size: high - low }, cross = { at: at - breadth / 2, size: breadth };
		const [x, y] = line === (axis === 'x') ? [cross, along] : [along, cross];
		return `left:${x.at}px;top:${y.at}px;width:${x.size}px;height:${y.size}px`;
	}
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

{#each tool.guides as guide, at (at)}
	<div aria-hidden="true" class="{guide.kind} {guide.axis}" data-layout-guide={guide.kind} data-axis={guide.axis} style={strip(guide)} style:--scene-thin="{thin}px"></div>
{/each}

<style>
	.selection, .grid, .handle, .area, .line, .gap {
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

	.line {
		background: var(--color-danger);
	}

	.gap {
		--scene-ink: linear-gradient(var(--color-danger) 0 0);
		background: var(--scene-ink), var(--scene-ink), var(--scene-ink);
		background-repeat: no-repeat;
	}

	.gap.x {
		background-position: left, right, center;
		background-size: var(--scene-thin) 100%, var(--scene-thin) 100%, 100% var(--scene-thin);
	}

	.gap.y {
		background-position: top, bottom, center;
		background-size: 100% var(--scene-thin), 100% var(--scene-thin), var(--scene-thin) 100%;
	}

	.handle {
		background: var(--color-slide-bg);
		border: solid var(--color-accent);
	}
</style>
