<script lang="ts">
	import { currentViewSearch } from '../../slices/hub-shell/index.ts';
	import { ThemeCompare, type ThemeMeta } from '../../slices/themes/index.ts';
	import { LibraryDetail, capture, tilePiece, type LibraryItemJson } from '../../slices/references/index.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import { tick } from 'svelte';

	let { workspace, move }: { workspace?: string; move: (search: `?${string}`) => Promise<void> } = $props();
	const prefix = $derived(workspace ? '/w/' + encodeURIComponent(workspace) : '');
	const api = $derived('/api' + prefix + '/library');
	let entry = $state.raw<LibraryItemJson>();
	let piece = $state<string>();
	let sheet = $state<string | null>(null);
	let copied = $state('');
	let took = $state('');
	const kinds = { site: '사이트', asset: '그림', effect: '효과', taste: '취향', deck: '발표 자료' };
	let opener: HTMLElement | null = null;
	let open = $state(false);
	let directory = $state.raw<{ items: LibraryItemJson[]; sets: { id: string; name: string }[] }>();
	let failed = $state(false);

	$effect(() => {
		const abort = new AbortController();
		directory = undefined;
		failed = false;
		fetch(api, { signal: abort.signal }).then(async (response) => {
			if (!response.ok) throw new Error();
			const data = await response.json();
			if (!abort.signal.aborted) directory = data;
		}).catch(() => { if (!abort.signal.aborted) failed = true; });
		return () => abort.abort();
	});

	async function copy(target: { item: string; piece?: string }) {
		try {
			await navigator.clipboard.writeText('item:' + target.item + (target.piece ? '/' + target.piece : ''));
			copied = '참조를 복사했습니다.';
		} catch { copied = '복사하지 못했습니다.'; }
	}
</script>

{#snippet sources(theme: ThemeMeta)}
	<div class="sources flex min-w-0 items-center gap-2" data-sources={theme.id} role="group" aria-label={theme.name + ' 출처'}>
		<span class="shrink-0 text-2xs text-muted-foreground">출처</span>
		{#each theme.sources as ref, i (i)}
			{@const item = directory?.items.find((row) => row.id === ref.item)}
			{#if item}
				{@const image = capture(item, ref.piece)}
				{@const name = item.title + (ref.piece ? ' · ' + tilePiece(item, ref.piece) : '')}
				<button type="button" aria-haspopup="dialog" aria-label={kinds[item.kind] + ' · ' + name} title={name + ' — ' + ref.took}
					class="flex min-w-0 items-center gap-2 rounded-md p-1 text-left hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
					onclick={(event) => {
						opener = event.currentTarget;
						entry = item; took = ref.took; piece = ref.piece; sheet = null; copied = ''; open = true;
					}}>
					{#if image}<img alt="" src={image} class="aspect-video w-14 shrink-0 border border-stage-line object-cover" />{/if}
					<span class="full min-w-0 text-2xs">{name}</span>
					<span class="short text-2xs">{item.kind === 'deck' && ref.piece ? tilePiece(item, ref.piece) : kinds[item.kind]}</span>
				</button>
			{:else if failed || directory}
				<span>출처를 읽지 못했습니다.</span>
			{/if}
		{/each}
	</div>
{/snippet}

{#key prefix}
	<ThemeCompare {prefix} {move} query={currentViewSearch()} {sources} sets={directory?.sets ?? []} />
{/key}

<Dialog.Root bind:open>
	<Dialog.Content showCloseButton={false} class="max-h-[90dvh] overflow-y-auto break-keep wrap-anywhere sm:max-w-3xl"
		onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(() => opener?.focus()); }}>
		{#if entry}
			<div class="flex items-center justify-between gap-2">
				<Dialog.Title>{entry.title}</Dialog.Title>
				<Button variant="outline" onclick={() => open = false}>출처 닫기</Button>
			</div>
			<Dialog.Description>{piece ? tilePiece(entry, piece) + ' · ' : ''}{took}</Dialog.Description>
			<LibraryDetail item={entry} {piece} sheetNumber={sheet} source={{ id: null, scenes: [], prefix, revision: 0 }}
				{api} revision={0} {copy} choose={(value, page) => { piece = value; sheet = page?.toString() ?? null; }} />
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
		.sources button { flex: 1; max-width: 4rem; }
		.sources .short { display: none; }
		.sources img { width: 100%; }
	}
</style>
