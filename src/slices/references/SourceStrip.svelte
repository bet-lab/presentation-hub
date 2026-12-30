<script lang="ts">
	import { tick } from 'svelte';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import { writeClipboard } from '$hub-ui/parts/clipboard.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { itemPieces } from './item.wire.ts';
	import { capture, tilePiece, sceneImage, type SceneSource } from './pictures.client.ts';
	import type { Catalog } from './browser.client.ts';
	import LibraryDetail from './LibraryDetail.svelte';

	let { theme, directory, source, format, onopen, folded = false }: {
		theme: { id: string; name: string; sources: { item: string; piece?: string; took: string }[] };
		directory: Catalog | null; source: SceneSource; format: (target: unknown) => string | null;
		onopen: (value: boolean) => void;
		/** 이름만 한 줄로 적고, 누르면 그림과 함께 편다 */
		folded?: boolean;
	} = $props();
	let unfolded = $state(false);
	const names = $derived(directory ? theme.sources.map((ref) => {
		const item = directory.items.find((row) => row.id === ref.item);
		if (!item || (ref.piece && !itemPieces(item).includes(ref.piece))) return '불러오지 못한 출처';
		return item.title + (ref.piece ? ' · ' + tilePiece(item, ref.piece) : '');
	}).join(', ') : '');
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
			await writeClipboard(text);
			copied = '주소를 복사했습니다.';
		} catch { copied = '복사하지 못했습니다.'; }
	}
</script>

{#if theme.sources.length}
	<div class="sources flex min-w-0 flex-wrap items-center gap-2" data-sources={theme.id} role="group" aria-label={theme.name + ' 출처'}>
		{#if folded}
			<button type="button" aria-expanded={unfolded} data-unfold
				class="label flex min-h-6 min-w-0 max-w-full items-center gap-1 rounded-sm text-2xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [@media(hover:none)]:min-h-11"
				onclick={() => unfolded = !unfolded}>
				<ChevronDown class={['size-3 shrink-0', unfolded && 'rotate-180']} aria-hidden="true" />
				<span class="shrink-0">출처 {theme.sources.length}</span>
				{#if !unfolded}<span class="truncate" title={names}>{names}</span>{/if}
			</button>
		{:else}
			<span class="label shrink-0 text-2xs text-muted-foreground">출처</span>
		{/if}
		{#if !folded || unfolded}
			<div class="list">
				{#each theme.sources as ref, i (i)}
					{@const item = directory?.items.find((row) => row.id === ref.item)}
					{#if item && (!ref.piece || itemPieces(item).includes(ref.piece))}
						{@const image = capture(item, ref.piece) ?? sceneImage(item, source)}
						{@const where = ref.piece && tilePiece(item, ref.piece)}
						{@const name = [item.title, where].filter(Boolean)}
						<button type="button" aria-haspopup="dialog" aria-label={kinds[item.kind] + ' · ' + name.join(' ')} title={name.join(' · ') + ' — ' + ref.took}
							class="flex min-w-0 max-w-full items-center gap-2 rounded-md p-1 text-left hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring [@media(hover:none)]:min-h-11"
							onclick={(event) => {
								opener = event.currentTarget;
								entryId = item.id; took = ref.took; piece = ref.piece; sheet = null; copied = ''; open = true;
							}}>
							{#if image}<img loading="lazy" alt="" src={image} class="aspect-video w-14 shrink-0 border border-stage-line object-cover" />{/if}
							<span class="min-w-0 text-2xs">
								<span class="title">{item.title}</span> {#if where}<span class="where">{where}</span>{/if}
							</span>
						</button>
					{:else if directory}
						<span>출처를 불러오지 못했습니다.</span>
					{/if}
				{/each}
			</div>
		{/if}
	</div>
{/if}

<Dialog.Root bind:open>
	<Dialog.Content class="max-h-[90dvh] overflow-y-auto break-keep wrap-anywhere sm:max-w-3xl"
		onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(() => opener?.focus()); }}>
		{#if entry}
			<Dialog.Header>
				<Dialog.Title>{entry.title}</Dialog.Title>
				<Dialog.Description>{piece ? tilePiece(entry, piece) + ' · ' : ''}{took}</Dialog.Description>
			</Dialog.Header>
			<LibraryDetail item={entry} {piece} sheetNumber={sheet} {source}
				{api} canvasVersion={directory?.canvasVersions?.[entry.id] ?? source.revision}
				{copy} choose={(value, page) => { piece = value; sheet = page?.toString() ?? null; }} />
			<span role="status">{copied}</span>
		{/if}
	</Dialog.Content>
</Dialog.Root>

<style>
	.sources { container-type: inline-size; }
	/* 넓으면 이름을 다 적고 줄을 이어 간다. 좁으면 칸을 맞추고 이름을 그림 옆 두 줄에 담는다. */
	.list { display: contents; }
	.where::before { content: '· '; }
	@container (max-width: 54rem) {
		.label:not(:only-child) { align-self: flex-start; padding-block: 0.8125rem; }
		.list { display: grid; flex: 1 1 0; min-width: 0; grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr)); column-gap: 0.5rem; }
		.where::before { content: none; }
		.title:only-child { display: -webkit-box; overflow: hidden; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; }
		.title:not(:only-child), .where { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
	}
	@container (max-width: 31rem) {
		.list { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	}
</style>
