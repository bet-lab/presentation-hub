<script lang="ts">
	import { tick } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import { itemPieces } from './item.wire.ts';
	import { capture, tilePiece, sceneImage, type SceneSource } from './pictures.client.ts';
	import type { Catalog } from './browser.client.ts';
	import LibraryDetail from './LibraryDetail.svelte';

	let { theme, directory, source, format, onopen }: {
		theme: { id: string; name: string; sources: { item: string; piece?: string; took: string }[] };
		directory: Catalog | null; source: SceneSource; format: (target: unknown) => string | null;
		onopen: (value: boolean) => void;
	} = $props();
	const api = $derived('/api' + source.prefix + '/library');
	let piece = $state<string>();
	let sheet = $state<string | null>(null);
	let copied = $state('');
	let took = $state('');
	let entryId = $state('');
	const entry = $derived(directory?.items.find((row) => row.id === entryId));
	const kinds = { site: '사이트', asset: '그림', effect: '효과', taste: '취향', deck: '발표 자료' };
	let opener: HTMLElement | null = null;
	let open = $state(false);

	$effect(() => {
		if (open && !entry) open = false;
		onopen(open);
	});

	async function copy(target: { item: string; piece?: string }) {
		const text = format(target);
		if (!text) return;
		try {
			await navigator.clipboard.writeText(text);
			copied = '참조를 복사했습니다.';
		} catch { copied = '복사하지 못했습니다.'; }
	}
</script>

{#if theme.sources.length}
	<div class="sources flex min-w-0 flex-wrap items-center gap-2" data-sources={theme.id} role="group" aria-label={theme.name + ' 출처'}>
		<span class="shrink-0 text-2xs text-muted-foreground">출처</span>
		{#each theme.sources as ref, i (i)}
			{@const item = directory?.items.find((row) => row.id === ref.item)}
			{#if item && (!ref.piece || itemPieces(item).includes(ref.piece))}
				{@const image = capture(item, ref.piece) ?? sceneImage(item, source)}
				{@const name = item.title + (ref.piece ? ' · ' + tilePiece(item, ref.piece) : '')}
				<button type="button" aria-haspopup="dialog" aria-label={kinds[item.kind] + ' · ' + name} title={name + ' — ' + ref.took}
					class="flex min-w-0 max-w-full items-center gap-2 rounded-md p-1 text-left hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
					onclick={(event) => {
						opener = event.currentTarget;
						entryId = item.id; took = ref.took; piece = ref.piece; sheet = null; copied = ''; open = true;
					}}>
					{#if image}<img loading="lazy" alt="" src={image} class="aspect-video w-14 shrink-0 border border-stage-line object-cover" />{/if}
					<span class="full min-w-0 text-2xs">{name}</span>
					<span class="short text-2xs" class:text-only={!image}>{item.kind === 'deck' && ref.piece ? tilePiece(item, ref.piece) : kinds[item.kind]}</span>
				</button>
			{:else if directory}
				<span>출처를 읽지 못했습니다.</span>
			{/if}
		{/each}
	</div>
{/if}

<Dialog.Root bind:open>
	<Dialog.Content showCloseButton={false} class="max-h-[90dvh] overflow-y-auto break-keep wrap-anywhere sm:max-w-3xl"
		onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(() => opener?.focus()); }}>
		{#if entry}
			<div class="flex items-center justify-between gap-2">
				<Dialog.Title>{entry.title}</Dialog.Title>
				<Button variant="outline" onclick={() => open = false}>출처 닫기</Button>
			</div>
			<Dialog.Description>{piece ? tilePiece(entry, piece) + ' · ' : ''}{took}</Dialog.Description>
			<LibraryDetail item={entry} {piece} sheetNumber={sheet} {source}
				{api} canvasVersion={directory?.canvasVersions?.[entry.id] ?? source.revision}
				{copy} choose={(value, page) => { piece = value; sheet = page?.toString() ?? null; }} />
			<span role="status">{copied}</span>
		{/if}
	</Dialog.Content>
</Dialog.Root>

<style>
	.sources { container-type: inline-size; }
	.short { display: none; }
	@container (max-width: 54rem) {
		.sources button { gap: 0.25rem; }
		.sources .full { display: none; }
		.sources .short { display: block; white-space: nowrap; }
	}
	@container (max-width: 31rem) {
		.sources button { flex: 1 0 3rem; max-width: 4rem; }
		.sources .short:not(.text-only) { display: none; }
		.sources img { width: 100%; }
	}
</style>
