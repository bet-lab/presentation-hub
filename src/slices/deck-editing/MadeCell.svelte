<script lang="ts">
	/** 고를 만든 슬라이드 한 칸. 찾을 때는 맞은 글을 한 줄 더 적는다. 칸의 높이는 모두 같다. */
	import type { HTMLButtonAttributes } from 'svelte/elements';
	import MarkedText from './MarkedText.svelte';
	import { titleParts, type FoundSlide } from './slide-find.client.ts';
	import { excerptLine } from './slide-view.client.ts';
	import SlidePicture from './SlidePicture.svelte';
	import type { Shot } from './take-view.client.ts';

	let { found, shot, query, here, section, class: extra, ...rest }: HTMLButtonAttributes & {
		found: FoundSlide;
		shot: Shot | null;
		query: string;
		/** 내용이 같은 슬라이드가 지금 덱에 있다 */
		here: boolean;
		section?: string;
	} = $props();
	const slide = $derived(found.slide);
</script>

<button type="button" class={['grid w-full content-start gap-1 rounded-md p-1 text-left hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-60 aria-busy:opacity-60', extra]}
	data-made-slide={slide.key} title="{slide.title} · {slide.deck.title}" {...rest}>
	<SlidePicture {shot} canvas={{ w: 1280, h: 720 }} ahead={false} />
	<span class="block min-w-0">
		<span class="line-clamp-1 font-medium break-all"><MarkedText parts={titleParts(slide.title, query)} /></span>
		{#if query.trim()}
			<span class="line-clamp-1 min-h-[1lh] text-2xs break-all text-muted-foreground"><MarkedText parts={excerptLine(found)} /></span>
		{/if}
		<span class="block truncate text-2xs text-muted-foreground tabular-nums">{here ? '이 덱에 있음 · ' : ''}{slide.index + 1}번 · {slide.deck.title}</span>
		{#if section}<span class="block truncate text-2xs text-muted-foreground" title={section}>{section}</span>{/if}
	</span>
</button>
