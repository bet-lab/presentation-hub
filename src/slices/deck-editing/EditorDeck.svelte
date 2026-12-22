<script lang="ts">
	import { tick } from 'svelte';
	import { X } from '@lucide/svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import { openEditorTab } from './editor-tab.svelte.ts';
	import type { BoxPick, EditorProps } from './editor.client.ts';
	import EditorPanels from './EditorPanels.svelte';
	import EditorCanvas from './EditorCanvas.svelte';
	import SegmentList from './SegmentList.svelte';
	import Inspector from './Inspector.svelte';

	let props: EditorProps = $props();
	let root = $state<HTMLElement>();
	let list = $state<ReturnType<typeof SegmentList>>();
	let canvas = $state<ReturnType<typeof EditorCanvas>>();
	let picked = $state.raw<BoxPick | null>(null);
	const tab = openEditorTab(() => props, {
		root: () => root,
		addBeat: () => canvas?.addBeat(),
		insert: () => list?.openInsert(),
		focus(id) {
			void tick().then(() => {
				if (!root?.isConnected || (actions.current().segment?.id ?? null) !== id) return;
				if (id) list?.focusSegment(id);
				else root.querySelector<HTMLElement>('[data-editor-stage] [data-scene-browser] input')?.focus();
			});
		}
	});
	const snapshot = $derived(tab.snapshot);
	const view = $derived(snapshot?.view);
	const { session } = tab;
	const { actions } = session;
</script>

<svelte:head>
	<title>{view?.deck.title ?? props.id} · 덱 편집</title>
</svelte:head>

{#if snapshot && view}
	<div bind:this={root} class="min-w-0" data-deck-editor={view.deck.id}>
		<EditorPanels {snapshot} offline={tab.offline} step={tab.run}>
			{#snippet outline()}
				<SegmentList {view} {actions} watchPicture={props.watchPicture} bind:this={list} />
			{/snippet}
			{#snippet stage()}
				{#if tab.notice}
					<div class="flex items-start gap-2 bg-muted p-2">
						<p role="status" class="min-w-0 grow text-warning">{tab.notice}</p>
						<Button aria-label="안내 닫기" variant="ghost" size="icon-sm" onclick={tab.dismiss}><X aria-hidden="true" /></Button>
					</div>
				{/if}
				{#each tab.lost as entry (entry)}
					<div role="alert" class="grid gap-1 bg-muted p-2" data-draft-lost>
						<div class="flex items-start gap-2">
							<p class="min-w-0 grow text-warning">{entry.label} 칸이 사라져 쓰던 글을 저장하지 못했습니다. 필요하면 옮겨 적으세요.</p>
							<Button aria-label="남긴 글 지우기" variant="ghost" size="icon-sm" onclick={() => tab.forget(entry)}><X aria-hidden="true" /></Button>
						</div>
						<Textarea readonly rows={3} class="bg-background" aria-label={'저장하지 못한 ' + entry.label} value={entry.text} />
					</div>
				{/each}
				<EditorCanvas bind:this={canvas} {session} {view} save={snapshot.save} offline={tab.offline} bind:picked />
			{/snippet}
			{#snippet details()}
				<Inspector {view} {actions} bind:picked />
			{/snippet}
		</EditorPanels>
	</div>
{:else if snapshot?.save.error}
	<div role="status" class="flex flex-wrap items-center gap-2 p-page">
		{snapshot.save.error}
		<Button variant="outline" onclick={() => void session.saving.retry()}>다시 읽기</Button>
	</div>
{:else}
	<p role="status" class="p-page text-muted-foreground">덱을 여는 중입니다.</p>
{/if}
