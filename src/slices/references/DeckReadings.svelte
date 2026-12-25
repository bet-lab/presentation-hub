<!-- 확인 그림은 원래 쪽 그림과 같은 자리에서 번갈아 본다. -->
<script lang="ts">
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import { readings } from './readings.client.ts';
	import type { LibraryItemJson } from './item.wire.ts';

	type Deck = NonNullable<Extract<LibraryItemJson, { kind: 'deck' }>['detail']>;
	let { deck, page, overlay, toggle, choose }: {
		deck: Deck; page: number; overlay: boolean; toggle: () => void; choose: (piece: string) => void;
	} = $props();
	const sheet = $derived(deck.pages[page - 1]);
	const values = $derived(readings({ characters: sheet.characters, imageArea: sheet.imageArea, ...deck.measurements }));
</script>

<div class="flex flex-wrap items-center gap-1" role="group" aria-label="쪽 선택">
	{#each deck.pages as entry, index (index + entry.image)}
		<ToggleButton size="sm" variant="ghost" pressed={page === index + 1}
			onclick={() => choose('page-' + (index + 1))}>{index + 1}쪽</ToggleButton>
	{/each}
	{#if sheet.overlay}
		<ToggleButton size="sm" pressed={overlay} onclick={toggle}>측정 위치 표시</ToggleButton>
	{/if}
</div>
<div class="space-y-1">
	{#if sheet.text}
		<details>
			<summary class="cursor-pointer font-medium">쪽 본문</summary>
			<p class="whitespace-pre-line py-2">{sheet.text}</p>
		</details>
	{/if}
	{#if sheet.note}<p class="text-muted-foreground">{sheet.note}</p>{/if}
	{#if sheet.width && sheet.height}<p class="text-muted-foreground">{sheet.width} × {sheet.height}</p>{/if}
	{#if values.length}
		<details>
			<summary class="cursor-pointer py-1 font-medium">측정값</summary>
			<dl class="divide-y divide-border">
				{#each values as row, index (index)}
					<div class="grid grid-cols-2 gap-2 py-1">
						<dt>{row.field}</dt>
						<dd class="text-right tabular-nums">{row.value}<br /><span class="text-muted-foreground">{row.method}</span></dd>
					</div>
				{/each}
			</dl>
		</details>
	{/if}
</div>
