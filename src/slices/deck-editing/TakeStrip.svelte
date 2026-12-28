<!-- 무대 아래의 버전 줄. 후보를 눌러 보면 쓰는 버전을 그대로 두고, 적용할 때만 편집으로 보낸다. -->
<script lang="ts">
	import { tick } from 'svelte';
	import Eye from '@lucide/svelte/icons/eye';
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

	let { view, actions, segment, candidate, choose, flush }: EditorPart & { segment: SegmentJson; candidate: string | undefined; choose(id?: string): void; flush: () => void } = $props();
	const takes = $derived(segment.takes ?? []);
	const previous = $derived(usedTake(segment)?.id);
	const choosing = $derived(!!candidate);
	const used = $derived(candidate ?? previous);
	const together = $derived(partnerText(view.deck, segment));
	const linked = $derived(segment.part !== undefined);
	const shots = $derived(takes.map((take) => undrawable(view, segment, take) === null ? shotOf(view, segment, take) : null));
	let row = $state<HTMLUListElement>();
	let keep = $state<HTMLElement | null>(null);

	$effect(() => {
		if (!used || !row) return;
		// 문서까지 움직이면 목록에서 무대로 돌아가던 스크롤을 취소한다. 버전 줄 안에서만 가로로 맞춘다.
		void tick().then(() => {
			const item = row?.querySelector('[aria-pressed="true"]')?.closest('li');
			if (!row || !item) return;
			const bounds = row.getBoundingClientRect();
			const { left, right } = item.getBoundingClientRect();
			if (left < bounds.left) row.scrollLeft += left - bounds.left;
			else if (right > bounds.right) row.scrollLeft += right - bounds.right;
		});
	});
</script>

<section class="border-t bg-background" aria-label="버전" data-takes={segment.id}>
	<div class="flex min-h-row flex-wrap items-center gap-x-2 px-3 py-1">
		<h2 class="text-2xs font-semibold">버전{#if takes.length}<span class="ml-1 font-normal tabular-nums text-muted-foreground">{takes.length}개</span>{/if}</h2>
		{#if takes.length}
			{#if candidate}
				<span class="text-2xs text-selected" data-browse-hint>미리보기 · 저장되지 않음</span>
				<Button size="sm" variant="outline" onclick={() => choose()}>원래대로</Button>
				<Button size="sm" disabled={!view.writable} onclick={() => candidate && switchTake({ view: actions.current(), actions }, candidate, segment.id, flush)}>이걸로 쓰기</Button>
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
			<Button bind:ref={keep} variant="ghost" size="sm" class="[@media(hover:none)]:min-h-11" disabled={choosing || !view.writable || linked} data-keep-look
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
				<li class="relative shrink-0">
					<button type="button" class="take grid w-full gap-1 rounded-md border p-1 text-left" class:chosen aria-pressed={chosen}
						title={[take.name, take.why, why].filter(Boolean).join('\n')} disabled={!view.writable || (!chosen && why !== null)} data-take={take.id}
						onclick={() => choose(take.id)}>
						<SlidePicture shot={shots[at]} canvas={view.deck.canvas} />
						<span class="grid px-0.5">
							<span class="truncate font-medium">{take.name}</span>
							{#if choosing && chosen}
								<span class="flex items-center gap-1 text-2xs text-selected"><Eye size={12} aria-hidden="true" />미리보는 중</span>
							{:else if choosing && previous === take.id}
								<span class="flex items-center gap-1 text-2xs text-muted-foreground"><Check size={12} aria-hidden="true" />쓰는 중</span>
							{:else if chosen}
								<span class="flex items-center gap-1 text-2xs text-selected"><Check size={12} aria-hidden="true" />쓰는 중</span>
							{:else if why !== null}
								<span class="truncate text-2xs text-warning">그릴 수 없음</span>
							{:else}
								<span class="truncate text-2xs text-muted-foreground">{take.why || dayOf(take.made)}</span>
							{/if}
						</span>
					</button>
					<span class="absolute top-1.5 right-1.5">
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
	@media (hover: none) { .keys { display: none; } }
</style>
