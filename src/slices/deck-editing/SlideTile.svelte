<!--
	여러 덱에서 모은 슬라이드 한 칸. 누르면 크게 보고, 오른쪽 위의 단추로 고른다. 덱의 비율과 관계없이 그림 상자는 16:9이고 글은 줄마다
	한 줄이라, 한 화면의 칸은 높이가 모두 같다.
-->
<script lang="ts">
	import CheckIcon from '@lucide/svelte/icons/check';
	import MarkedText from './MarkedText.svelte';
	import { otherDecks, titleParts, type FoundSlide } from './slide-find.client.ts';
	import { excerptLine, slidePlace } from './slide-view.client.ts';
	import SlidePicture from './SlidePicture.svelte';
	import type { Shot } from './take-view.client.ts';

	let { found, shot, query, inDeck, order, picking, tabindex = 0, navigate, view, pick }: {
		found: FoundSlide;
		shot: Shot | null;
		query: string;
		/** 둘레에 같은 덱의 것만 있다 */
		inDeck: boolean;
		/** 몇 번째로 골랐는지. 고르지 않았으면 0이다 */
		order: number;
		/** 고른 것이 하나라도 있다. 고르는 단추를 늘 보인다 */
		picking: boolean;
		tabindex?: number;
		navigate?(event: KeyboardEvent): void;
		view(): void;
		/** range면 앞에 고른 것부터 이어서 고른다 */
		pick(range: boolean): void;
	} = $props();

	const slide = $derived(found.slide);
	const searching = $derived(!!query.trim());
	const place = $derived(slidePlace(found, otherDecks(found), inDeck));
	const name = $derived(`${slide.index + 1}번 「${slide.title}」`);
</script>

<li class="group relative min-w-0" data-slide={slide.key}>
	<button type="button" {tabindex} onkeydown={navigate} onclick={view} data-slide-open
		class="grid w-full content-start gap-1.5 rounded-md text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
		<span class={['block rounded-sm [&>[data-picture]]:rounded-sm', order ? 'outline-2 outline-primary' : 'group-hover:[&>[data-picture]]:border-foreground/40!']}>
			<SlidePicture {shot} canvas={{ w: 1280, h: 720 }} ahead={false} />
		</span>
		<span class="block min-w-0">
			<span class="line-clamp-1 font-medium break-all" title={slide.title}><MarkedText parts={titleParts(slide.title, query)} /></span>
			{#if searching}
				<span class="line-clamp-1 min-h-[1lh] break-all text-muted-foreground" data-slide-excerpt><MarkedText parts={excerptLine(found)} /></span>
			{/if}
			<span class="block truncate text-2xs text-muted-foreground tabular-nums" title={slide.deck.title}>{place}</span>
		</span>
	</button>
	<button type="button" {tabindex} onkeydown={navigate} aria-label="{name} 고르기{order ? `, 고른 차례 ${order}` : ''}" aria-pressed={order > 0} data-slide-pick onclick={(event) => pick(event.shiftKey)}
		class={['absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-sm border text-2xs font-semibold tabular-nums shadow-xs outline-none',
			'focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:size-8',
			order ? 'border-primary bg-primary text-primary-foreground' : 'bg-background text-transparent hover:text-muted-foreground',
			!order && !picking && 'opacity-0 group-hover:opacity-100 [@media(hover:none)]:hidden']}>
		{#if order}{order}{:else}<CheckIcon class="size-4" aria-hidden="true" />{/if}
	</button>
</li>
