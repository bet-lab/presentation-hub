<!-- 비교와 확대 화면에서 적용 대상 덱, 덱 전체 범위, 현재/후보 테마와 슬라이드·장면 위치를 함께 보여 준다. -->
<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { positionPrimary, type StopPlace } from './positions.client.ts';
	import type { ThemeMeta } from './theme.wire.ts';

	let {
		mode, deck, title, slideCount, usingId, usingName, selected, place, stop, total, editHref, decks, canChooseDeck, chooseDeck, useAction
	}: {
		mode: 'compare' | 'enlarged';
		/** 비어 있으면 내장 견본 덱을 보는 중이다 */
		deck: string;
		title: string;
		slideCount: number | null;
		usingId?: string;
		usingName: string | null;
		selected?: ThemeMeta;
		place: StopPlace | null;
		stop: number;
		total: number;
		editHref: string;
		decks: readonly { id: string; title: string }[];
		/** 견본을 보고 있고 쓰기 가능한 공간에 선택할 덱이 있다 */
		canChooseDeck: boolean;
		chooseDeck: (id: string) => void;
		useAction?: Snippet<[ThemeMeta]>;
	} = $props();

	let pickingDeck = $state(false);
	let pickTrigger = $state<HTMLElement | null>(null);
	$effect.pre(() => { if (deck || !canChooseDeck) pickingDeck = false; });

	async function closePicker() {
		pickingDeck = false;
		await tick();
		pickTrigger?.focus({ preventScroll: true });
	}
	function onPickerKey(event: KeyboardEvent) {
		if (event.key !== 'Escape' || !pickingDeck) return;
		event.preventDefault();
		event.stopPropagation();
		void closePicker();
	}
</script>

{#if mode === 'enlarged'}
	{#if deck}
		<section aria-label="테마 적용 대상" data-target-summary="deck"
			class="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-md border border-border bg-muted p-pane">
			<div class="min-w-0 flex-1 space-y-0.5">
				<p class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-2xs text-muted-foreground">
					<span>적용할 덱</span>
					<span aria-hidden="true">·</span>
					<span>{slideCount ? `슬라이드 ${slideCount}장 전체` : '덱 전체'}</span>
					<span aria-hidden="true">·</span>
					<span>현재 {usingName ?? '확인 중'} 테마</span>
					{#if selected && usingId && selected.id !== usingId}
						<span aria-hidden="true">·</span>
						<span>비교 중 {selected.name}</span>
					{/if}
				</p>
				<p class="text-sm font-semibold text-foreground break-keep wrap-anywhere" data-target-deck>{title}</p>
				{#if total > 0}
					<p class="flex flex-wrap items-center gap-x-1.5 text-2xs tabular-nums text-muted-foreground" data-target-position>
						<span>{positionPrimary(place, stop, total)}</span>
						{#if place}
							<span aria-hidden="true">·</span>
							<span>전체 {place.stop} / {place.totalStops}</span>
						{/if}
					</p>
				{/if}
			</div>
			<div class="flex min-w-0 max-w-full flex-wrap items-center gap-2 max-sm:w-full">
				{#if editHref}
					<Button variant="outline" href={editHref} class="max-sm:w-full [@media(hover:none)]:min-h-11">덱 편집 열기</Button>
				{/if}
				{#if selected && usingId && useAction}
					{@render useAction(selected)}
				{/if}
			</div>
		</section>
	{:else}
		<section aria-label="견본 덱 안내" data-target-summary="specimen"
			class="space-y-2 rounded-md border border-border bg-muted px-3 py-2">
			<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
				<div class="min-w-0 flex-1 space-y-0.5">
					<p class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-2xs text-muted-foreground">
						<span>테마 살펴보기</span>
						<span aria-hidden="true">·</span>
						<span>{slideCount ? `견본 슬라이드 ${slideCount}장` : '견본 덱'}</span>
						{#if selected}
							<span aria-hidden="true">·</span>
							<span>비교 중 {selected.name}</span>
						{/if}
					</p>
					<p class="text-sm font-semibold text-foreground" data-target-deck>테마 견본 덱</p>
					{#if total > 0}
						<p class="flex flex-wrap items-center gap-x-1.5 text-2xs tabular-nums text-muted-foreground" data-target-position>
							<span>{positionPrimary(place, stop, total)}</span>
							{#if place}
								<span aria-hidden="true">·</span>
								<span>전체 {place.stop} / {place.totalStops}</span>
							{/if}
						</p>
					{/if}
				</div>
				{#if canChooseDeck}
					<Button variant="outline" bind:ref={pickTrigger} aria-expanded={pickingDeck}
						class="max-sm:w-full [@media(hover:none)]:min-h-11"
						onkeydown={onPickerKey}
						onclick={() => { pickingDeck = !pickingDeck; }}>적용할 덱 선택</Button>
				{/if}
			</div>
			{#if pickingDeck && canChooseDeck}
				<div class="space-y-2 border-t border-border pt-2" role="group" aria-label="적용할 덱 목록">
					<p class="text-2xs text-muted-foreground">견본에는 테마를 적용할 수 없습니다. 적용할 덱을 고르세요.</p>
					<div class="flex flex-wrap items-center gap-2">
						{#each decks as choice (choice.id)}
							<Button variant="outline" class="max-w-full [@media(hover:none)]:min-h-11"
								onkeydown={onPickerKey}
								onclick={() => { pickingDeck = false; chooseDeck(choice.id); }}>
								<span class="truncate">{choice.title || choice.id}</span>
							</Button>
						{/each}
						<Button variant="ghost" class="[@media(hover:none)]:min-h-11" onkeydown={onPickerKey} onclick={() => void closePicker()}>취소</Button>
					</div>
				</div>
			{/if}
		</section>
	{/if}
{:else if deck}
	<div data-target-summary="deck"
		class="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-md border border-border bg-muted px-3 py-2 max-sm:w-full max-sm:basis-full">
		<div class="min-w-0 flex-1 space-y-0.5">
			<div class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
				<strong class="min-w-0 text-xs font-semibold text-foreground break-keep wrap-anywhere" data-target-deck>{title}</strong>
				<span class="text-2xs text-muted-foreground">{slideCount ? `슬라이드 ${slideCount}장 전체` : '덱 전체'}</span>
			</div>
			<p class="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-2xs text-muted-foreground">
				<span>현재 테마 · {usingName ?? '확인 중'}</span>
				{#if selected && selected.id !== usingId}
					<span aria-hidden="true">/</span>
					<span>비교 중 · {selected.name}</span>
				{/if}
				{#if total > 0}
					<span aria-hidden="true">·</span>
					<span class="tabular-nums" data-target-position>
						{positionPrimary(place, stop, total)}{#if place} (전체 {place.stop}/{place.totalStops}){/if}
					</span>
				{/if}
			</p>
		</div>
		{#if editHref}
			<Button variant="outline" href={editHref} class="shrink-0 [@media(hover:none)]:min-h-11">덱 편집 열기</Button>
		{/if}
	</div>
{:else if selected || total > 0}
	<p data-target-summary="specimen" class="min-w-0 flex-1 text-2xs text-muted-foreground max-sm:basis-full">
		견본 덱{slideCount ? ` · 슬라이드 ${slideCount}장` : ''}{#if selected} · 비교 중 · {selected.name}{/if}{#if total > 0} · <span class="tabular-nums" data-target-position>{positionPrimary(place, stop, total)}{#if place} (전체 {place.stop}/{place.totalStops}){/if}</span>{/if}
	</p>
{/if}
