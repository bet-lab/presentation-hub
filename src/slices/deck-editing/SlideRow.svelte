<!-- 한 덱 안에서는 브라우저의 가로 스크롤을 쓴다. 세로 휠과 터치 방향 판정은 가로채지 않는다. -->
<script lang="ts">
	import { onMount, type Snippet } from 'svelte';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { SlideDeckJson } from './slide-list.wire.ts';
	import { editedDay } from './slide-view.client.ts';

	let { deck, count, columns, positions, showAll, children }: {
		deck: SlideDeckJson;
		count: number;
		columns: number;
		positions: Map<string, number>;
		showAll(id: string): void;
		children: Snippet<[number, (event: KeyboardEvent) => void]>;
	} = $props();

	let list: HTMLUListElement;
	let offset = $state(0);
	let focused = $state(0);
	const last = $derived(Math.max(0, count - columns));
	const first = $derived(Math.min(last, Math.round(offset)));
	const stop = $derived(focused >= first && focused < Math.min(count, first + columns) ? focused : first);
	const touch = '[@media(hover:none)]:size-11';

	// 모두 보기를 닫거나 창 폭을 바꿔도 같은 장부터 보인다. 픽셀 대신 첫 장의 차례를 기억한다.
	function stride() {
		const [a, b] = list.children;
		return b ? b.getBoundingClientRect().left - a.getBoundingClientRect().left : 0;
	}
	function remember() {
		const step = stride();
		if (!step) return;
		// 두 칸 사이에 멈춰도 끝에 조금 남은 장을 단추로 마저 볼 수 있다.
		offset = Math.max(0, Math.min(last, list.scrollLeft / step));
		positions.set(deck.id, first);
	}
	onMount(() => {
		const resize = new ResizeObserver(() => {
			offset = Math.min(last, positions.get(deck.id) ?? 0);
			list.scrollLeft = first * stride();
		});
		resize.observe(list);
		return () => resize.disconnect();
	});

	function page(direction: number) {
		list.scrollTo({ left: (first + direction * columns) * stride(), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
	}

	function navigate(event: KeyboardEvent) {
		if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
		const target = event.currentTarget;
		if (!(target instanceof HTMLElement)) return;
		const index = Array.from(list.children).findIndex((item) => item.contains(target));
		const to = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 :
			event.key === 'ArrowLeft' ? index - 1 : event.key === 'ArrowRight' ? index + 1 : null;
		if (to === null) return;
		event.preventDefault();
		const next = list.children[to]?.querySelector<HTMLElement>(target.hasAttribute('data-slide-pick') ? '[data-slide-pick]' : '[data-slide-open]');
		next?.focus({ preventScroll: true });
		next?.scrollIntoView({ inline: 'nearest', block: 'nearest' });
	}
</script>

<section class={last ? 'mb-2 min-w-0' : 'mb-7 min-w-0'} aria-labelledby="slides-{deck.id}">
	<div class="mb-2 flex items-center gap-2">
		<h2 id="slides-{deck.id}" class="min-w-0 truncate font-semibold" title={deck.title}>{deck.title}</h2>
		<span class="shrink-0 text-muted-foreground tabular-nums">{count}장{#if deck.edited !== undefined}<span class="max-sm:hidden"> · {editedDay(deck.edited)}</span>{/if}</span>
		{#if last}
			<div class="ml-auto flex shrink-0 items-center gap-1">
				<!-- design-lint: arrow-only — 덱 안에서 이전 화면으로 움직이는 방향을 짝으로 표시한다. -->
				<Button variant="ghost" size="icon" class={touch} aria-label="이전 슬라이드" disabled={offset < 0.01} onclick={() => page(-1)}><ChevronLeft aria-hidden="true" /></Button>
				<!-- design-lint: arrow-only — 덱 안에서 다음 화면으로 움직이는 방향을 짝으로 표시한다. -->
				<Button variant="ghost" size="icon" class={touch} aria-label="다음 슬라이드" disabled={offset > last - 0.01} onclick={() => page(1)}><ChevronRight aria-hidden="true" /></Button>
				<Button variant="link" size="sm" class="[@media(hover:none)]:min-h-11" aria-label="「{deck.title}」 모두 보기" id="all-slides-{deck.id}" onclick={() => showAll(deck.id)}>모두 보기</Button>
			</div>
		{/if}
	</div>
	<ul bind:this={list} aria-label={deck.title} data-slide-row class="strip" style:--columns={columns} onscroll={remember}
		onfocusin={(event) => { const item = event.target instanceof Element && event.target.closest('li'); if (item) focused = Array.from(list.children).indexOf(item); }}>
		{@render children(stop, navigate)}
	</ul>
	{#if last}
		<!-- 운영체제가 스크롤바를 자동으로 숨겨도 잡고 이동할 수 있게 한다. -->
		<input type="range" class="rail" min="0" max={last} step="1" value={first}
			aria-label="{deck.title} 슬라이드 가로 이동" aria-valuetext="{count}장 중 {first + 1}~{first + columns}번"
			style:--thumb="{columns / count * 100}%"
			oninput={(event) => { list.scrollLeft = event.currentTarget.valueAsNumber * stride(); }} />
	{/if}
</section>

<style>
	.strip {
		display: grid;
		grid-auto-flow: column;
		grid-auto-columns: calc((100% + 1rem) / var(--columns) - 1rem);
		gap: 1rem;
		overflow-x: auto;
		overscroll-behavior-x: contain;
		scroll-snap-type: x proximity;
		scrollbar-width: none;
		/* 첫 칸과 마지막 칸의 초점 외곽선도 보인다. */
		margin: -4px;
		padding: 4px;
		scroll-padding: 4px;
	}
	.strip > :global(li) { scroll-snap-align: start; }
	.rail {
		display: block;
		width: 100%;
		height: 24px;
		margin-top: 4px;
		appearance: none;
		cursor: pointer;
		border-radius: 4px;
		background: transparent;
	}
	.rail:focus-visible { outline: 2px solid var(--ring); }
	.rail::-webkit-slider-runnable-track {
		height: 8px;
		border-radius: 4px;
		background: var(--border);
	}
	.rail::-webkit-slider-thumb {
		appearance: none;
		width: max(44px, var(--thumb));
		height: 24px;
		margin-top: -8px;
		border-block: 8px solid transparent;
		border-radius: 5px / 12px;
		background: var(--muted-foreground) padding-box;
		cursor: grab;
	}
	.rail:hover::-webkit-slider-thumb, .rail:focus-visible::-webkit-slider-thumb { background-color: var(--foreground); }
	.rail:active::-webkit-slider-thumb { background-color: var(--selected); cursor: grabbing; }
	@media (hover: none) {
		.rail { height: 44px; }
	}
</style>
