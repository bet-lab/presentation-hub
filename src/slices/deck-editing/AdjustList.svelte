<!-- 이 구간에 덧씌운 값의 목록. 다른 멈춤점에서 쓰는 값까지 지우지 않도록 한꺼번에 지우는 단추는 두지 않는다. -->
<script lang="ts">
	import { tick } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Field from '$hub-ui/ui/field/index.ts';
	import type { EditorView } from './editor.client.ts';
	import { itemName, lackOf, valueTexts } from './element-summary.client.ts';
	import type { ElementTool } from './element-tool.svelte.ts';
	import type { AdjustJson } from './format.wire.ts';
	import { fontLabel } from './theme-fonts.client.ts';

	let { view, tool }: { view: EditorView; tool: ElementTool } = $props();
	const items = $derived(view.segment?.adjust ?? []);
	const free = $derived(view.segment?.scene === 'free-layout');
	let heading = $state<HTMLElement>();
	let issue = $state('');

	/** 줄이 사라지면 초점이 문서로 빠지므로 목록의 머리로 옮긴다 */
	async function remove(event: MouseEvent, item: AdjustJson) {
		const held = document.activeElement === event.currentTarget;
		issue = tool.remove(item);
		await tick();
		if (held && !issue) heading?.focus();
	}
</script>

{#if items.length}
	<details class="border-b pb-3" data-adjust-list>
		<summary bind:this={heading} class="cursor-pointer rounded-sm font-semibold [@media(hover:none)]:py-3">고친 요소 {items.length}개</summary>
		<ul class="mt-2 grid gap-2">
			{#each items as item, index (JSON.stringify([item.at, item.text]))}
				{@const lack = lackOf(view, index)}
				<li class="flex items-start gap-1">
					<button type="button" class="grid min-h-8 min-w-0 grow rounded-sm text-left hover:underline disabled:no-underline focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:min-h-11"
						disabled={free || tool.paused} onclick={() => tool.choose(item)}>
						<span class="truncate font-medium">{itemName(view, item)}</span>
						<span class="break-words text-muted-foreground">{valueTexts(item, fontLabel).join(', ')}</span>
						{#if lack}<span class="text-warning">{lack}</span>{/if}
					</button>
					<Button variant="ghost" size="sm" class="[@media(hover:none)]:h-11" aria-label={itemName(view, item) + ' 되돌리기'} disabled={!tool.editable}
						onclick={(event) => remove(event, item)}>되돌리기</Button>
				</li>
			{/each}
		</ul>
		{#if issue}<Field.Error>{issue}</Field.Error>{/if}
	</details>
{/if}
