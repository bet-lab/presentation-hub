<!-- 무대 아래의 버전 줄. 그림을 누르면 그 버전을 쓰고, 앞에 쓰던 것은 고친 채로 그 자리에 남는다. -->
<script lang="ts">
	import { tick } from 'svelte';
	import Eye from '@lucide/svelte/icons/eye';
	import { BROWSE_MS } from './save.client.ts';
	import Check from '@lucide/svelte/icons/check';
	import Columns2 from '@lucide/svelte/icons/columns-2';
	import CopyPlus from '@lucide/svelte/icons/copy-plus';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Kbd } from '$hub-ui/ui/kbd/index.ts';
	import DeckScreenLink from './DeckScreenLink.svelte';
	import type { EditorPart } from './editor.client.ts';
	import type { SegmentJson } from './format.wire.ts';
	import PictureRetry from './PictureRetry.svelte';
	import SlidePicture from './SlidePicture.svelte';
	import { dayOf, keepLook, partnerText, shotOf, switchTake, undrawable, usedTake } from './take-view.client.ts';
	import TakeMenu from './TakeMenu.svelte';

	let { view, actions, segment, browsing, flush }: EditorPart & { segment: SegmentJson; browsing: boolean; flush: () => void } = $props();
	const takes = $derived(segment.takes ?? []);
	const used = $derived(usedTake(segment)?.id);
	const stored = $derived(browsing ? view.stored?.deck.segments.find((row) => row.id === segment.id) : undefined);
	const previous = $derived(stored && usedTake(stored)?.id);
	const choosing = $derived(browsing && previous !== undefined && previous !== used);
	const together = $derived(partnerText(view.deck, segment));
	const linked = $derived(segment.part !== undefined);
	const shots = $derived(takes.map((take) => undrawable(view, segment, take) === null ? shotOf(view, segment, take) : null));
	let row = $state<HTMLUListElement>();
	let keep = $state<HTMLElement | null>(null);

	$effect(() => {
		if (!used || !row) return;
		void tick().then(() => row?.querySelector('[aria-pressed="true"]')?.closest('li')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
	});
</script>

<section class="border-t bg-background" aria-label="버전" data-takes={segment.id}>
	<div class="flex min-h-row flex-wrap items-center gap-x-2 px-3 py-1">
		<h2 class="text-2xs font-semibold">버전{#if takes.length}<span class="ml-1 tabular-nums">{takes.length}</span>{/if}</h2>
		{#if takes.length}
			{#if browsing}
				<span class="text-2xs text-selected" data-browse-hint>마지막 선택 {BROWSE_MS / 1000}초 뒤 자동 저장</span>
				<Button size="sm" variant="outline" disabled={!view.writable} onclick={() => flush()}>지금 저장</Button>
			{:else}
				<span class="keys flex items-center gap-1 text-2xs text-muted-foreground"><Kbd>V</Kbd> 다음 버전</span>
			{/if}
			{#if together}<span class="min-w-0 truncate text-2xs text-muted-foreground" data-take-partners>{together}</span>{/if}
		{/if}
		<div class="ml-auto flex shrink-0 items-center">
			<PictureRetry {shots} />
			{#if takes.length && !view.peek}
				<DeckScreenLink {view} {actions} to="versions" segment={segment.id} variant="outline" size="sm" class="[@media(hover:none)]:min-h-11" data-compare-takes>
					{#snippet icon()}<Columns2 aria-hidden="true" />{/snippet}나란히 보기
				</DeckScreenLink>
			{/if}
			<Button bind:ref={keep} variant="ghost" size="sm" class="[@media(hover:none)]:min-h-11" disabled={!view.writable || linked} data-keep-look
				title={linked ? '이어진 슬라이드에는 버전을 남길 수 없습니다. 먼저 연결을 끊으세요.' : '지금 모습을 버전으로 남기고, 이어서 고치는 것은 새 버전에 적습니다'}
				onclick={() => keepLook({ view: actions.current(), actions })}>
				<CopyPlus aria-hidden="true" />지금 모습 남겨 두기
			</Button>
		</div>
	</div>
	{#if takes.length}
		<ul bind:this={row} class="flex gap-2 overflow-x-auto px-3 pt-0.5 pb-2.5" style:--count={takes.length}>
			{#each takes as take, at (segment.id + ' ' + take.id)}
				{@const chosen = take.id === used}
				{@const why = undrawable(view, segment, take)}
				<li class="group relative shrink-0">
					<button type="button" class="take grid w-full gap-1 rounded-md border p-1 text-left" class:chosen aria-pressed={chosen}
						title={[take.name, take.why, why].filter(Boolean).join('\n')} disabled={!view.writable || (!chosen && why !== null)} data-take={take.id}
						onclick={() => switchTake({ view: actions.current(), actions }, take.id)}>
						<SlidePicture shot={shots[at]} canvas={view.deck.canvas} />
						<span class="grid px-0.5">
							<span class="truncate font-medium">{take.name}</span>
							{#if choosing && chosen}
								<span class="flex items-center gap-1 text-2xs text-selected"><Eye size={12} aria-hidden="true" />미리보는 중</span>
							{:else if choosing && previous === take.id}
								<span class="flex items-center gap-1 text-2xs text-muted-foreground"><Check size={12} aria-hidden="true" />저장된 버전</span>
							{:else if chosen}
								<span class="flex items-center gap-1 text-2xs text-selected"><Check size={12} aria-hidden="true" />쓰는 중</span>
							{:else if why !== null}
								<span class="truncate text-2xs text-warning">그릴 수 없음</span>
							{:else}
								<span class="truncate text-2xs text-muted-foreground">{take.why || dayOf(take.made)}</span>
							{/if}
						</span>
					</button>
					<span class="menu absolute top-1.5 right-1.5">
						<TakeMenu {view} {actions} {segment} {take} class="bg-background/90"
							removed={() => void tick().then(() => (row?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? keep)?.focus())} />
					</span>
				</li>
			{/each}
		</ul>
	{/if}
</section>

<style>
	li { width: clamp(8.5rem, calc((100% - (var(--count) - 1) * 0.5rem) / var(--count)), 11rem); }
	.take { border-color: transparent; }
	.take:hover:not(:disabled) { background: var(--accent); }
	.take.chosen { border-color: var(--selected); }
	button:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
	.menu { opacity: 0; }
	.group:hover .menu, .group:focus-within .menu { opacity: 1; }
	@media (hover: none) { .menu { opacity: 1; } .keys { display: none; } }
</style>
