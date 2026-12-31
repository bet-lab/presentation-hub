<!-- 썸네일은 저장된 덱의 그림이다. 여기서는 저장 전의 내용과 매체로, 눈에 들어온 슬라이드만 그린다. -->
<script lang="ts">
	import { untrack } from 'svelte';
	import type { EditorSession } from './editor-session.client.ts';
	import type { DeckJson, SegmentJson } from './format.wire.ts';
	import { createDeckPreview, type PreviewGenerationJson, type PreviewState } from './preview.client.ts';

	let { generation, deck, segment, title, files, ondraw }: {
		generation: PreviewGenerationJson;
		deck: DeckJson;
		segment: SegmentJson;
		title: string;
		ondraw?(segment: string): void;
		files: EditorSession['unsaved'];
	} = $props();

	let visible = $state(false);
	let frame = $state<HTMLIFrameElement>();
	let previewState = $state.raw<PreviewState | null>(null);

	function watch(node: HTMLElement) {
		const observer = new IntersectionObserver((entries) => { visible = !!entries.at(-1)?.isIntersecting; });
		observer.observe(node);
		return () => observer.disconnect();
	}

	$effect(() => {
		const element = frame;
		if (!element) return;
		const link = createDeckPreview({
			frame: element, generation, files,
			publish(next) {
				previewState = next;
				if (next.result) ondraw?.(next.result.segment);
			}
		});
		const target = { segment: segment.id, beat: segment.beats.length };
		untrack(() => link.show(deck, target));
		return () => {
			link.dispose();
			previewState = null;
		};
	});
</script>

<span class="pointer-events-none relative grid w-full place-items-center overflow-hidden outline outline-stage-line bg-canvas text-2xs text-muted-foreground"
	style:aspect-ratio={deck.canvas.w + ' / ' + deck.canvas.h} {@attach watch}>
	{#if visible}
		<iframe bind:this={frame} src={generation.player} {title} tabindex="-1" inert
			data-drawn-segment={previewState?.result?.segment} class={['absolute inset-0 block size-full border-0', { invisible: !previewState?.result }]}></iframe>
		{#if previewState?.error}
			<span>슬라이드를 그리지 못했습니다.</span>
		{:else if !previewState?.result}
			<span>슬라이드 불러오는 중…</span>
		{/if}
	{/if}
</span>
