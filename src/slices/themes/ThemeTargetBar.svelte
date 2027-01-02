<!-- 비교와 확대 화면에서 적용 대상 덱, 덱 전체 범위, 현재/후보 테마와 슬라이드·장면 위치를 함께 보여 준다. -->
<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { positionPrimary, type StopPlace } from './positions.client.ts';
	import type { ThemeMeta } from './theme.wire.ts';

	let {
		mode, deck, title, showDeckId = false, duplicateDecks = new Set<string>(), slideCount, usingId, usingName, selected, place, stop, total, editHref, decks, canChooseDeck,
		applyBlockedReason = '', applyBlockId, language = '', chooseDeck, useAction, editTheme, insertTemplate, application
	}: {
		mode: 'compare' | 'enlarged';
		/** 비어 있으면 내장 견본 덱을 보는 중이다 */
		deck: string;
		title: string;
		/** 같은 제목을 쓰는 다른 덱이 있어 현재 덱의 ID를 함께 보여야 한다 */
		showDeckId?: boolean;
		/** 목록 안에서 제목이 겹치는 덱 ID 집합 */
		duplicateDecks?: ReadonlySet<string>;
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
		/** 최신 덱 판을 확인하지 못해 적용이 막힌 이유 */
		applyBlockedReason?: string;
		applyBlockId?: string;
		/** 덱의 언어와 그 언어로 쓸 수 있는 테마 */
		language?: string;
		chooseDeck: (id: string) => void;
		useAction?: Snippet<[ThemeMeta]>;
		/** 보던 장면에서 초안을 여는 단추. 검사 칸이나 초안이 열려 있으면 그쪽에 있다 */
		editTheme?: Snippet<[ThemeMeta]>;
		insertTemplate?: Snippet;
		application?: Snippet;
	} = $props();

	let pickingDeck = $state(false);
	let pickTrigger = $state<HTMLElement | null>(null);
	const deckChoices = $derived(decks.map((choice) => {
		const label = choice.title || choice.id;
		const duplicate = duplicateDecks.has(choice.id);
		return { id: choice.id, label, duplicate, idOnly: duplicate && label === choice.id };
	}));
	/** 블록 태그 앞뒤의 공백은 그릴 때 사라진다. 이어 읽는 글은 한 문자열로 만든다. */
	const position = $derived(positionPrimary(place, stop, total) + (place ? ` (전체 ${place.stop}/${place.totalStops})` : ''));
	const specimenSummary = $derived(['견본 덱', slideCount && `슬라이드 ${slideCount}장`, selected && `비교 중 · ${selected.name}`].filter(Boolean).join(' · '));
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
			class="flex min-w-0 max-w-full flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-md border border-border bg-muted p-pane">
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
				<div class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
					<p class="min-w-0 max-w-full text-sm font-semibold text-foreground break-keep wrap-anywhere" data-target-deck>{title}</p>
					{#if showDeckId}
						<span class="min-w-0 max-w-full font-mono text-2xs text-muted-foreground whitespace-normal wrap-anywhere" data-target-deck-id={deck}>ID {deck}</span>
					{/if}
				</div>
				{#if total > 0}
					<p class="flex flex-wrap items-center gap-x-1.5 text-2xs tabular-nums text-muted-foreground" data-target-position>
						<span>{positionPrimary(place, stop, total)}</span>
						{#if place}
							<span aria-hidden="true">·</span>
							<span>전체 {place.stop} / {place.totalStops}</span>
						{/if}
					</p>
				{/if}
				{#if language}<p class="text-2xs text-muted-foreground break-keep wrap-anywhere" data-target-language>{language}</p>{/if}
				{#if applyBlockedReason}
					<p id={applyBlockId} data-apply-blocked class="text-2xs text-muted-foreground break-keep wrap-anywhere">{applyBlockedReason}</p>
				{/if}
			</div>
			<div class="flex min-w-0 max-w-full flex-wrap items-center gap-2 max-sm:w-full">
				{#if editHref}
					<Button variant="outline" href={editHref} class="max-sm:w-full [@media(hover:none)]:min-h-11">덱 편집 열기</Button>
				{/if}
				{#if selected && editTheme}<span class="contents max-sm:*:w-full">{@render editTheme(selected)}</span>{/if}
				{#if selected && usingId && useAction}
					{@render useAction(selected)}
				{/if}
			</div>
			{@render application?.()}
		</section>
	{:else}
		<section aria-label="견본 덱 안내" data-target-summary="specimen"
			class="min-w-0 max-w-full space-y-2 rounded-md border border-border bg-muted px-3 py-2">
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
				<div class="flex min-w-0 flex-wrap items-center gap-2 max-sm:w-full">
					{#if selected && editTheme}<span class="contents max-sm:*:w-full">{@render editTheme(selected)}</span>{/if}
					{@render insertTemplate?.()}
					{#if canChooseDeck}
						<Button variant="outline" bind:ref={pickTrigger} aria-expanded={pickingDeck}
							class="max-sm:grow [@media(hover:none)]:min-h-11"
							onkeydown={onPickerKey}
							onclick={() => { pickingDeck = !pickingDeck; }}>적용할 덱 선택</Button>
					{/if}
				</div>
			</div>
			{#if pickingDeck && canChooseDeck}
				<div class="min-w-0 space-y-2 border-t border-border pt-2" role="group" aria-label="적용할 덱 목록">
					<p class="text-2xs text-muted-foreground">견본에는 테마를 적용할 수 없습니다. 적용할 덱을 고르세요.</p>
					<div class="flex min-w-0 flex-wrap items-center gap-2">
						{#each deckChoices as choice (choice.id)}
							<Button variant="outline"
								class={[
									'min-w-0 max-w-full shrink [@media(hover:none)]:min-h-11',
									choice.duplicate && 'h-auto min-h-control flex-wrap justify-start gap-x-1.5 gap-y-0.5 py-1 text-left whitespace-normal'
								]}
								title={choice.duplicate ? `${choice.label} (${choice.id})` : undefined}
								onkeydown={onPickerKey}
								onclick={() => { pickingDeck = false; chooseDeck(choice.id); }}>
								{#if choice.idOnly}
									<span class="min-w-0 max-w-full font-mono whitespace-normal wrap-anywhere" data-deck-id={choice.id}>{choice.id}</span>
								{:else}
									<span class="min-w-0 max-w-full truncate">{choice.label}</span>
									{#if choice.duplicate}
										<span class="min-w-0 max-w-full font-mono text-2xs text-muted-foreground whitespace-normal wrap-anywhere" data-deck-id={choice.id}>({choice.id})</span>
									{/if}
								{/if}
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
		class="flex min-w-0 max-w-full flex-1 flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-md border border-border bg-muted px-3 py-2 max-sm:w-full max-sm:basis-full">
		<div class="min-w-0 flex-1 space-y-0.5">
			<div class="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
				<strong class="min-w-0 max-w-full text-xs font-semibold text-foreground break-keep wrap-anywhere" data-target-deck>{title}</strong>
				{#if showDeckId}
					<span class="min-w-0 max-w-full font-mono text-2xs text-muted-foreground whitespace-normal wrap-anywhere" data-target-deck-id={deck}>ID {deck}</span>
				{/if}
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
					<span class="tabular-nums" data-target-position>{position}</span>
				{/if}
			</p>
			{#if language}<p class="text-2xs text-muted-foreground break-keep wrap-anywhere" data-target-language>{language}</p>{/if}
			{#if applyBlockedReason}
				<p id={applyBlockId} data-apply-blocked class="text-2xs text-muted-foreground break-keep wrap-anywhere">{applyBlockedReason}</p>
			{/if}
		</div>
		{#if editHref}
			<Button variant="outline" href={editHref} class="shrink-0 [@media(hover:none)]:min-h-11">덱 편집 열기</Button>
		{/if}
		{@render application?.()}
	</div>
{:else if selected || total > 0}
	<!-- 휴대폰에서는 바로 위의 고르개 셋이 같은 덱, 테마, 자리를 보이므로 그림에 자리를 준다. 옆자리가 좁은 화면에서는 아래 줄로 내려 접히지 않게 하고, 넓은 화면에서는 검색 칸의 글과 같은 높이에 둔다 -->
	<p data-target-summary="specimen" class="min-w-0 flex-1 text-2xs text-muted-foreground min-[87rem]:pt-[calc((var(--spacing-control)-1lh)/2)] max-[87rem]:order-last max-[87rem]:basis-full max-sm:sr-only">
		{total > 0 ? specimenSummary + ' · ' : specimenSummary}{#if total > 0}<span class="tabular-nums" data-target-position>{position}</span>{/if}
	</p>
{/if}
