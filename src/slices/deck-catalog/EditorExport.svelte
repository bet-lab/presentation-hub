<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { createListSubscription } from '$hub-ui/parts/list-subscription.ts';
	import { clearFailure, showFailure } from '$hub-ui/parts/failure-toast.ts';
	import ExportDeck from './ExportDeck.svelte';
	import { readBuildGeneration, readDeckList, readDeckRevision, type DeckListJson } from './list.wire.ts';

	let { workspace, openEvents }: {
		workspace?: string;
		openEvents(url: string): EventTarget & { readonly readyState: number; close(): void };
	} = $props();
	let exporter: ReturnType<typeof ExportDeck>;
	let decks = $state.raw<DeckListJson['decks']>([]);
	let stop: (() => void) | undefined;
	const failed = '저장된 덱을 읽지 못했습니다.';
	const urls = $derived(workspace === undefined ? {
		baked: (id: string) => resolve('/decks/[id]/offline', { id }),
		made: (id: string) => resolve('/decks/[id]/export', { id }),
		stops: (id: string) => resolve('/decks/[id]/stops', { id })
	} : {
		made: (id: string) => resolve('/w/[name]/decks/[id]/export', { name: workspace, id }),
		stops: (id: string) => resolve('/w/[name]/decks/[id]/stops', { name: workspace, id })
	});

	function close() {
		stop?.();
		stop = undefined;
		clearFailure(failed);
	}
	onDestroy(close);

	/** 구독과 첫 조회를 함께 시작한다. 이후에는 창을 다시 열지 않고 목록만 갈아 끼운다. */
	export function show(id: string, restore: () => void, chosen?: readonly string[]) {
		close();
		const url = workspace === undefined ? resolve('/decks.json') : resolve('/w/[name]/decks.json', { name: workspace });
		const events = workspace === undefined ? resolve('/events') : resolve('/w/[name]/events', { name: workspace });
		let shown = false;
		const listing = createListSubscription(async (signal) => {
			const list = await fetch(url, { signal }).then(async response =>
				response.ok ? readDeckList(await response.json()) : null).catch(() => null);
			if (signal.aborted) return null;
			if (!list || (!shown && !list.decks.some(deck => deck.id === id))) {
				if (!shown) {
					close();
					restore();
					showFailure(failed, () => show(id, restore, chosen));
				} else showFailure(failed, () => void listing.load());
				return null;
			}
			clearFailure(failed);
			decks = list.decks;
			if (!shown) {
				await tick();
				if (signal.aborted) return null;
				shown = true;
				exporter.show(id, restore, chosen);
			}
			return list.revision ?? null;
		});
		stop = listing.follow({
			open: () => openEvents(events), retryClosed: workspace === undefined,
			changes: {
				decks: data => { if (readDeckRevision(data) !== null) void listing.load(); },
				build: data => { if (readBuildGeneration(data) !== null) void listing.load(); }
			}
		});
	}
</script>

<ExportDeck bind:this={exporter} {workspace} {decks} {urls} onClose={close} />
