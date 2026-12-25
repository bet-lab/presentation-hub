<!-- 덱의 쪽을 앞뒤로 넘기고 작은 그림으로 고른다. 쪽이 많아도 Tab 자리는 고른 쪽 하나다. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { pageStep } from './keyboard.client.ts';

	let { pictures, page, choose, children }: {
		pictures: (string | undefined)[]; page: number; choose: (page: number) => void; children?: Snippet;
	} = $props();
	let strip = $state<HTMLDivElement>();

	const thumb = (number: number) => strip?.children[number - 1];

	/** 고른 쪽이 가려졌을 때만 가운데로 옮긴다. 상세의 세로 위치는 그대로 둔다. */
	$effect(() => {
		const chosen = thumb(page);
		if (!strip || !(chosen instanceof HTMLElement)) return;
		const left = chosen.offsetLeft - strip.offsetLeft;
		if (left < strip.scrollLeft || left + chosen.offsetWidth > strip.scrollLeft + strip.clientWidth) {
			strip.scrollLeft = left - (strip.clientWidth - chosen.offsetWidth) / 2;
		}
	});

	/** 작은 그림에 초점이 있으면 초점도 고른 쪽을 따라간다. */
	function key(event: KeyboardEvent) {
		const step = pageStep(event);
		if (!step) return;
		event.preventDefault();
		if (page + step < 1 || page + step > pictures.length) return;
		const next = thumb(page + step);
		if (strip?.contains(document.activeElement) && next instanceof HTMLElement) next.focus({ preventScroll: true });
		choose(page + step);
	}
</script>

<svelte:window onkeydown={key} />

<div class="space-y-1">
	<div class="flex flex-wrap items-center gap-1">
		{#if pictures.length > 1}
			<!-- design-lint: arrow-only — 이전 쪽으로 넘기는 단추. 이름은 aria-label 이 말한다 -->
			<Button variant="ghost" size="icon" class="[@media(hover:none)]:min-w-11" aria-label="이전 쪽"
				disabled={page <= 1} onclick={() => choose(page - 1)}><ChevronLeftIcon /></Button>
			<span class="min-w-14 text-center tabular-nums" aria-live="polite">{page} / {pictures.length}쪽</span>
			<!-- design-lint: arrow-only — 다음 쪽으로 넘기는 단추. 이름은 aria-label 이 말한다 -->
			<Button variant="ghost" size="icon" class="[@media(hover:none)]:min-w-11" aria-label="다음 쪽"
				disabled={page >= pictures.length} onclick={() => choose(page + 1)}><ChevronRightIcon /></Button>
		{/if}
		{@render children?.()}
	</div>
	{#if pictures.length > 1}
		<div bind:this={strip} role="group" aria-label="쪽 선택" class="flex gap-2 overflow-x-auto p-0.5 pb-2">
			{#each pictures as src, index (index + (src ?? ''))}
				{@const number = index + 1}
				<button type="button" aria-pressed={page === number} tabindex={page === number ? 0 : -1} onclick={() => choose(number)}
					class="group grid w-22 shrink-0 gap-0.5 text-2xs text-muted-foreground aria-pressed:font-semibold aria-pressed:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
					<img {src} alt="" loading="lazy" decoding="async"
						class="aspect-video w-full border border-border bg-canvas object-contain group-hover:border-input group-aria-pressed:border-selected" />
					{number}쪽
				</button>
			{/each}
		</div>
	{/if}
</div>
