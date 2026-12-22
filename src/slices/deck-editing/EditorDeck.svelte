<script lang="ts">
	import { tick } from 'svelte';
	import { X } from '@lucide/svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { editorPins } from './editor-pins.svelte.ts';
	import { openEditorTab } from './editor-tab.svelte.ts';
	import type { EditorProps } from './editor.client.ts';
	import EditorPanels from './EditorPanels.svelte';
	import EditorCanvas from './EditorCanvas.svelte';
	import SegmentList from './SegmentList.svelte';
	import Inspector from './Inspector.svelte';

	let props: EditorProps = $props();
	const { Composer, address } = editorPins();
	let interactive = $state(false);
	let scrubbing = $state(false);
	let layoutBusy = $state(false);
	let root = $state<HTMLElement>();
	let list = $state<ReturnType<typeof SegmentList>>();
	let canvas = $state<ReturnType<typeof EditorCanvas>>();
	const tab = openEditorTab(() => props, {
		root: () => root,
		locked: () => interactive || !!root?.querySelector('[data-pin-active]'),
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
	<Composer {view} {address} save={snapshot.save} offline={tab.offline}
		busy={interactive || scrubbing || layoutBusy} select={actions.select} flush={session.saving.flush} dirty={tab.pinDirty}>
		{#snippet children(pins)}
			<div bind:this={root} class="min-w-0" data-deck-editor={view.deck.id}>
				<EditorPanels {snapshot} offline={tab.offline} step={tab.run} pinActive={pins.active} pinExpanded={pins.expanded}>
					{#snippet outline()}
						<SegmentList {view} {actions} bind:this={list} />
					{/snippet}
					{#snippet stage()}
						{#if tab.notice}
							<div class="flex items-start gap-2 bg-muted p-2">
								<p role="status" class="min-w-0 grow text-warning">{tab.notice}</p>
								<Button aria-label="안내 닫기" variant="ghost" size="icon-sm" onclick={tab.dismiss}><X aria-hidden="true" /></Button>
							</div>
						{/if}
						<EditorCanvas bind:this={canvas} {pins} bind:interactive bind:scrubbing bind:layoutBusy {session} {view} save={snapshot.save} offline={tab.offline} />
					{/snippet}
					{#snippet details()}
						{@render pins.side()}
						<div inert={pins.active}><Inspector {view} {actions} /></div>
					{/snippet}
				</EditorPanels>
			</div>
		{/snippet}
	</Composer>
{:else if snapshot?.save.error}
	<div role="status" class="flex flex-wrap items-center gap-2 p-page">
		{snapshot.save.error}
		<Button variant="outline" onclick={() => void session.saving.retry()}>다시 읽기</Button>
	</div>
{:else}
	<p role="status" class="p-page text-muted-foreground">덱을 여는 중입니다.</p>
{/if}
