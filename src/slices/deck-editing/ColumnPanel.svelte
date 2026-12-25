<!-- 지금 장에 두 단으로 나뉜 묶음이 있을 때 그 폭의 비율과 좌우. -->
<script lang="ts">
	import { ArrowLeftRight } from '@lucide/svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Field from '$hub-ui/ui/field/index.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import { COLUMN_PRESETS, flipPatch, presetOf, presetPatch } from './element-drag.client.ts';
	import type { ElementTool } from './element-tool.svelte.ts';

	let { tool }: { tool: ElementTool } = $props();
	const columns = $derived(tool.columns);
	const disabled = $derived(!tool.editable || tool.away !== '');
	let issue = $state('');
	function choose(name: string) {
		const patch = columns && presetPatch(columns, name);
		if (patch) issue = tool.change('columns', patch);
	}
</script>

{#if columns}
	<div class="grid gap-1 border-b pb-4" data-column-controls>
		<h3 class="font-semibold">단 비율</h3>
		<div class="flex gap-1">
			<ToggleGroup.Root type="single" variant="outline" class="min-w-0 flex-1" aria-label="단 비율" {disabled}
				bind:value={() => presetOf(columns), choose}>
				{#each COLUMN_PRESETS as [label] (label)}
					<ToggleGroup.Item value={label} class="h-8 flex-1 px-0 tabular-nums aria-checked:bg-accent aria-checked:font-semibold [@media(hover:none)]:h-11">{label}</ToggleGroup.Item>
				{/each}
			</ToggleGroup.Root>
			{#if columns.pair}
				<!-- design-lint: arrow-only — 두 단이 자리를 맞바꾸는 그림이고, 이름은 aria-label과 title이 읽는다 -->
				<Button variant="outline" size="icon-lg" class="[@media(hover:none)]:size-11" aria-label="좌우 바꾸기" title="좌우 바꾸기" aria-pressed={columns.swapped}
					{disabled} onclick={() => { issue = tool.change('columns', flipPatch(columns)); }}><ArrowLeftRight aria-hidden="true" /></Button>
			{/if}
		</div>
		<!-- 고른 요소가 있으면 위의 칸이 같은 까닭을 적는다 -->
		{#if tool.away && !tool.picked}<p role="status" class="text-muted-foreground">{tool.away}</p>{/if}
		{#if issue}<Field.Error>{issue}</Field.Error>{/if}
	</div>
{/if}
