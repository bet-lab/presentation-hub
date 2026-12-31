<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { showFailure } from '$hub-ui/parts/failure-toast.ts';
	import ExportDeck from './ExportDeck.svelte';
	import { readDeckList, type DeckListJson } from './list.wire.ts';

	let { workspace, restore }: { workspace?: string; restore(): void } = $props();
	let exporter: ReturnType<typeof ExportDeck>;
	let decks = $state.raw<DeckListJson['decks']>([]);
	let reading: AbortController | undefined;
	const urls = $derived(workspace === undefined ? {
		baked: (id: string) => resolve('/decks/[id]/offline', { id }),
		made: (id: string) => resolve('/decks/[id]/export', { id }),
		stops: (id: string) => resolve('/decks/[id]/stops', { id })
	} : {
		made: (id: string) => resolve('/w/[name]/decks/[id]/export', { name: workspace, id }),
		stops: (id: string) => resolve('/w/[name]/decks/[id]/stops', { name: workspace, id })
	});

	/** 편집기에서 열어도 저장된 파일과 자동 굽기의 판정은 덱 목록과 같다. */
	export async function show(id: string, chosen: readonly string[]) {
		reading?.abort();
		const mine = reading = new AbortController();
		try {
			const response = await fetch(workspace === undefined ? resolve('/decks.json') :
				resolve('/w/[name]/decks.json', { name: workspace }), { signal: mine.signal });
			const list = response.ok && readDeckList(await response.json());
			if (!list || !list.decks.some(deck => deck.id === id)) throw new Error();
			if (mine.signal.aborted) return;
			decks = list.decks;
			await tick();
			if (!mine.signal.aborted) exporter.show(id, restore, chosen);
		} catch {
			if (mine.signal.aborted) return;
			restore();
			showFailure('저장된 덱을 읽지 못했습니다.', () => void show(id, chosen));
		}
	}
	onDestroy(() => reading?.abort());
</script>

<ExportDeck bind:this={exporter} {workspace} {decks} {urls} />
