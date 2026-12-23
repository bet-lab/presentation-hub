<script lang="ts">
	import { untrack } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import CoveredFrame from '$hub-ui/parts/CoveredFrame.svelte';
	import type { BoxPick, EditorView } from './editor.client.ts';
	import type { EditorSession } from './editor-session.client.ts';
	import type { DeckSaveState } from './save.client.ts';
	import EditorConflict from './EditorConflict.svelte';
	import SceneBrowser from './SceneBrowser.svelte';
	import Timeline from './Timeline.svelte';
	import FreeLayoutTools from './FreeLayoutTools.svelte';

	let { session, view, save, offline, picked = $bindable() }: {
		session: EditorSession;
		view: EditorView;
		save: DeckSaveState;
		offline: boolean;
		picked: BoxPick | null;
	} = $props();
	let frame = $state<HTMLIFrameElement | null>(null);
	let timeline = $state<ReturnType<typeof Timeline>>();
	const segment = $derived(view.segment);
	const index = $derived(view.deck.segments.findIndex((row) => row === segment));
	const warnings = $derived(view.warnings.filter((issue) => issue.path.startsWith('/segments/' + index + '/')));
	const size = $derived(view.deck.canvas);
	const result = $derived(view.preview?.result);

	export function addBeat() {
		timeline?.addBeat();
	}

	$effect(() => {
		const node = frame;
		const editor = session;
		if (!node) return;
		return untrack(() => editor.connect(node));
	});
</script>

<section class="flex min-h-full min-w-0 flex-col bg-canvas" aria-label="무대" data-editor-stage>
	<div class="flex justify-between gap-2 border-b bg-background px-3 py-2.5">
		<h2 class="font-semibold">무대</h2>
		{#if segment}
			<span class="text-2xs tabular-nums text-muted-foreground">구간 {index + 1} / {view.deck.segments.length}</span>
		{/if}
	</div>
	<div class="stage-body my-auto w-full">
		<EditorConflict {save} {session} {offline} />
		{#if segment}
			{#each warnings as warning (warning)}
				<p role="status" class="mb-2 text-warning">{warning.message}</p>
			{/each}
			<div class="relative overflow-hidden border border-stage-line" style:aspect-ratio={size.w + '/' + size.h} data-canvas-wrap>
				{#key view.generation.id}
					<CoveredFrame
						bind:frame
						src={view.generation.player}
						title={view.deck.title}
						label="편집 무대"
						class="size-full"
						frameData={{ 'data-drawn-stop': result?.at.toString(), 'data-drawn-segment': result?.segment }}
					/>
				{/key}
			</div>
			{#if view.preview?.error}
				<div role="status" class="mt-2 flex flex-wrap items-center gap-2 text-warning">
					{view.preview.error}
					<Button variant="outline" size="sm" onclick={() => session.retryPreview()}>무대 다시 그리기</Button>
				</div>
			{/if}
		{:else}
			<SceneBrowser {view} actions={session.actions} />
		{/if}
	</div>
	{#if segment}
		{#if frame && segment.scene === 'free-layout'}
			<div class="border-t bg-background px-3 py-2">
				<FreeLayoutTools {view} actions={session.actions} {frame} bind:picked />
			</div>
		{/if}
		<Timeline {view} actions={session.actions} bind:this={timeline} />
	{/if}
</section>

<style>
	.stage-body { padding: clamp(0.75rem, 2vw, 2rem); }
</style>
