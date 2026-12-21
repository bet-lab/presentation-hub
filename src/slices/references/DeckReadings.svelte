<!-- 확인 그림은 원래 쪽 그림과 같은 자리에서 번갈아 본다. -->
<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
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
		<Button size="sm" variant={page === index + 1 ? 'secondary' : 'ghost'}
			aria-pressed={page === index + 1} onclick={() => choose('page-' + (index + 1))}>{index + 1}쪽</Button>
	{/each}
	{#if sheet.overlay}
		<Button variant="outline" size="sm" aria-pressed={overlay} onclick={toggle}>확인 그림</Button>
	{/if}
</div>
<div class="space-y-1">
	{#if sheet.text}<p class="line-clamp-3 whitespace-pre-line font-semibold">{sheet.text}</p>{/if}
	{#if sheet.note}<p class="text-muted-foreground">{sheet.note}</p>{/if}
	{#if sheet.width && sheet.height}<p class="text-muted-foreground">{sheet.width} × {sheet.height}</p>{/if}
	{#if values.length || sheet.text}
		<details>
			<summary class="cursor-pointer py-1 font-medium">{values.length ? '잰 값' : '쪽 본문'}</summary>
			{#if values.length}
				<dl class="divide-y divide-border">
					{#each values as row, index (index)}
						<div class="grid grid-cols-2 gap-2 py-1">
							<dt>{row.field}</dt>
							<dd class="text-right tabular-nums">{row.value}<br /><span class="text-muted-foreground">{row.method}</span></dd>
						</div>
					{/each}
				</dl>
			{/if}
			{#if sheet.text}<p class="whitespace-pre-line py-2">{sheet.text}</p>{/if}
		</details>
	{/if}
</div>
