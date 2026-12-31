<script lang="ts">
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import * as DropdownMenu from '$hub-ui/ui/dropdown-menu/index.ts';
	import type { EditorPart } from './editor.client.ts';
	import { sectionGap } from './segment-order.client.ts';
	import type { SectionBlock } from './sections.client.ts';

	let { view, actions, block, folded, toggle, rename, select, shift }: EditorPart & {
		block: SectionBlock; folded: boolean; toggle(): void; rename(from: HTMLElement): void; select(): void; shift(step: -1 | 1): void;
	} = $props();
	let trigger: HTMLButtonElement | null = $state(null);
	const touch = '[@media(hover:none)]:min-h-11';
	const ids = $derived(view.deck.segments.filter((row) => row.section === block.id).map((row) => row.id));
</script>

<li class="flex items-center gap-1 bg-muted px-2 py-1" data-section-header>
	<button type="button" class="flex min-h-7 min-w-0 grow items-center gap-2 px-1 text-left {touch}" data-section-toggle
		aria-expanded={!folded} onclick={toggle} title={block.name}>
		{#if folded}<Plus size={15} class="shrink-0" aria-hidden="true" />{:else}<Minus size={15} class="shrink-0" aria-hidden="true" />{/if}
		<span class="truncate font-semibold">{block.name}</span>
		<span class="shrink-0 text-xs tabular-nums text-muted-foreground">{block.ids.length}장</span>
	</button>
	<DropdownMenu.Root>
		<DropdownMenu.Trigger bind:ref={trigger} aria-label={block.name + ' 구역 메뉴'} class="grid size-7 shrink-0 place-items-center rounded-md hover:bg-background [@media(hover:none)]:size-11">
			<Ellipsis size={16} aria-hidden="true" />
		</DropdownMenu.Trigger>
		<DropdownMenu.Content class="w-52" align="end" collisionPadding={8}>
			<DropdownMenu.Item class={touch} onSelect={select}>구역 전체 선택 · {ids.length}장</DropdownMenu.Item>
			<DropdownMenu.Item class={touch} disabled={!view.writable} onSelect={() => { if (trigger) rename(trigger); }}>구역 이름 바꾸기…</DropdownMenu.Item>
			<DropdownMenu.Separator />
			<DropdownMenu.Item class={touch} disabled={!view.writable || sectionGap(view.deck, ids, -1) === null} onSelect={() => shift(-1)}>구역 앞으로 옮기기</DropdownMenu.Item>
			<DropdownMenu.Item class={touch} disabled={!view.writable || sectionGap(view.deck, ids, 1) === null} onSelect={() => shift(1)}>구역 뒤로 옮기기</DropdownMenu.Item>
			<DropdownMenu.Separator />
			<DropdownMenu.Item class={touch} disabled={!view.writable} onSelect={() => actions.commit({ kind: 'ungroupSection', id: block.id })}>구역 풀기 · {ids.length}장</DropdownMenu.Item>
		</DropdownMenu.Content>
	</DropdownMenu.Root>
</li>
