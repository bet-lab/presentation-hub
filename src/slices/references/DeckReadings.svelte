<!-- 확인 그림은 원래 쪽 그림과 같은 자리에서 번갈아 본다. -->
<script lang="ts">
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import PageStrip from './PageStrip.svelte';
	import Swatches from './Swatches.svelte';
	import { mediaUrl } from './pictures.client.ts';
	import { impression, readings } from './readings.client.ts';
	import type { LibraryItemJson } from './item.wire.ts';

	type Deck = NonNullable<Extract<LibraryItemJson, { kind: 'deck' }>['detail']>;
	let { deck, page, overlay, toggle, choose }: {
		deck: Deck; page: number; overlay: boolean; toggle: () => void; choose: (piece: string) => void;
	} = $props();
	const sheet = $derived(deck.pages[page - 1]);
	const values = $derived(readings({ characters: sheet.characters, imageArea: sheet.imageArea, ...deck.measurements }));
	const summary = $derived(impression(deck.measurements ?? {}));
	/** 글자 크기와 여백은 이 쪽 크기에서 잰 값이다. */
	const lines = $derived(sheet.width && sheet.height ? [...summary.lines, ['쪽 크기', `${sheet.width} × ${sheet.height}`]] : summary.lines);
</script>

<PageStrip pictures={deck.pages.map((entry) => mediaUrl(entry.image))} {page} choose={(number) => choose('page-' + number)}>
	{#if sheet.overlay}
		<ToggleButton size="sm" pressed={overlay} onclick={toggle}>측정 위치 표시</ToggleButton>
	{/if}
</PageStrip>
{#if summary.colors.length || lines.length}
	<!-- 접어 둔 표를 열지 않아도 덱의 인상을 읽는다. 쪽이 아니라 덱 전체에서 고른 값이다. -->
	<dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2">
		{#if summary.colors.length}
			<dt class="text-muted-foreground">색</dt>
			<dd><Swatches colors={summary.colors} /></dd>
		{/if}
		{#each lines as [name, text] (name)}
			<dt class="text-muted-foreground">{name}</dt>
			<dd class="tabular-nums">{text}</dd>
		{/each}
	</dl>
{/if}
<div class="space-y-1">
	{#if sheet.text}
		<details>
			<summary class="cursor-pointer font-medium [@media(hover:none)]:py-3">쪽 본문</summary>
			<p class="whitespace-pre-line py-2">{sheet.text}</p>
		</details>
	{/if}
	{#if sheet.note}<p class="text-muted-foreground">{sheet.note}</p>{/if}
	{#if values.length}
		<details>
			<summary class="cursor-pointer py-1 font-medium [@media(hover:none)]:py-3">측정값</summary>
			<dl class="divide-y divide-border">
				{#each values as row, index (index)}
					<div class="grid grid-cols-2 gap-2 py-1">
						<dt>{row.field}</dt>
						<dd class="text-right tabular-nums">
							{#if row.value.startsWith('#')}<span class="mr-1 inline-block size-3 border border-border align-[-2px]" style:background-color={row.value}></span>{/if}{row.value}<br /><span class="text-muted-foreground">{row.method}</span></dd>
					</div>
				{/each}
			</dl>
		</details>
	{/if}
</div>
