<!-- 바뀐 구간의 목록. 덱 설정이 맨 위, 멈춘 화면이 같은 구간과 구간 밖의 변경은 접어서 아래에 둔다 -->
<script lang="ts">
	import type { Component } from 'svelte';
	import { reviewScope } from './review-scope.svelte.ts';
	import { causeText } from './change-list.client.ts';
	import type { SegmentChange } from './changes.wire.ts';
	import ListPicture from './ListPicture.svelte';
	import { placeKey } from './notes.client.ts';
	import type { ReviewView } from './review-view.svelte.ts';

	let { view, outside, name, ChangedFiles }: {
		view: ReviewView; outside: readonly string[]; name: string;
		ChangedFiles: Component<{ workspace: string; files: readonly string[] }>;
	} = $props();
	let expanded = $state(false);
	let unfolded = $state(false);
	const deck = $derived(view.deck);
	const { Scope } = reviewScope();
	const changes = $derived(view.review.changes);
	const { pictures } = $derived(view);
	/** 복제한 덱은 구간의 이름이 원본과 같다. 덱을 바꾸면 줄을 새로 만들어 앞 덱의 그림이 남지 않게 한다. */
	const keyOf = ({ id }: SegmentChange) => placeKey(deck?.id ?? '', id);
	const ratio = (item: SegmentChange) => {
		const canvas = deck?.canvas[item.next ? 'next' : 'now'];
		return canvas ? canvas.w + '/' + canvas.h : '16/9';
	};

	// 보던 구간이 접히면 접힌 묶음을 펼쳐 고른 표시가 사라지지 않게 한다
	$effect(() => { if (view.row && view.folded.includes(view.row)) unfolded = true; });
	const chosen = (current: boolean) => (node: HTMLElement) => { if (current) node.scrollIntoView({ block: 'nearest' }); };
</script>

{#snippet change(item: SegmentChange)}
	{@const current = item === view.row}
	{@const left = view.notesOf(item.id).length}
	<li>
		<button type="button" class="change" aria-current={current ? 'true' : undefined} data-change={item.id} disabled={view.waiting} onclick={() => view.choose(item.id)} {@attach chosen(current)}>
			<span class="picture"><ListPicture {pictures} src={view.address(item, item.next ? 'next' : 'now', 0)} ratio={ratio(item)} faded={!item.next} /></span>
			<span class="min-w-0">
				<span class="line-clamp-2 text-xs font-medium wrap-anywhere"><span class="mr-1.5 font-normal text-muted-foreground tabular-nums">{view.numberOf(item)}</span>{view.titleOf(item)}</span>
				<span class="mt-0.5 block text-2xs text-muted-foreground">{causeText(item)}</span>
				{#if item.both}<span class="block text-2xs font-medium text-warning">라이브에서도 고침</span>{/if}
				{#if left}<span class="block text-2xs font-medium text-selected">고칠 점 {left}개</span>{/if}
			</span>
		</button>
	</li>
{/snippet}

<nav class={['list', !deck?.settings.length && !outside.length && !changes?.setup.length && 'bare']} aria-label="바뀐 슬라이드">
	{#if deck?.settings.length}
		<section class="px-3 py-2.5 text-xs" aria-label="덱 설정" data-deck-settings>
			{#each view.settings ?? [] as value (value.label)}
				<dl class="flex flex-wrap justify-between gap-x-2 py-0.5">
					<dt class="text-muted-foreground">{value.label}</dt>
					<dd class="min-w-0 wrap-anywhere">{#if value.before === null && value.after === null}바뀜{:else}{value.before ?? '없음'} → {value.after ?? '없음'}{/if}</dd>
				</dl>
			{:else}
				<p class="text-muted-foreground">덱 설정 {deck.settings.length}개를 읽고 있습니다.</p>
			{/each}
			{#if deck.both}<p class="mt-1 text-2xs font-medium text-warning">라이브에서도 고침</p>{/if}
		</section>
	{/if}
	{#if view.seen.length}<ol class="segments">{#each view.seen as item (keyOf(item))}{@render change(item)}{/each}</ol>{/if}
	{#if view.folded.length}
		<details class="segments" bind:open={unfolded} data-folded>
			<summary class="cursor-pointer px-3 py-2.5 text-xs text-muted-foreground hover:text-foreground">멈춘 장면이 같은 슬라이드 {view.folded.length}장</summary>
			<ol>{#each view.folded as item (keyOf(item))}{@render change(item)}{/each}</ol>
		</details>
	{/if}
	{#if outside.length}
		<details class="px-3 py-2.5 text-2xs" data-outside bind:open={expanded}>
			<summary class="cursor-pointer text-muted-foreground hover:text-foreground [@media(hover:none)]:min-h-11 [@media(hover:none)]:content-center">함께 반영되는 변경 {outside.length}개</summary>
			{#if expanded}<ChangedFiles workspace={name} files={outside} />{/if}
		</details>
	{/if}
	{#if changes?.setup.length}
		<div class="px-3"><Scope {changes} display="settings" /></div>
	{/if}
</nav>

<style>
	.list { position: sticky; top: calc(var(--spacing-bar) + var(--review-bar)); height: calc(100svh - var(--spacing-bar) - var(--review-bar)); overflow-y: auto; border-right: 1px solid var(--border); }
	.list > * + * { border-top: 1px solid var(--border); }
	.change { display: grid; width: 100%; grid-template-columns: 6rem minmax(0, 1fr); gap: 0.625rem; align-items: start; padding: 0.625rem 0.75rem; text-align: left; cursor: pointer; }
	.change:hover { background: var(--accent); }
	.change[aria-current] { background: var(--muted); }
	.change[aria-current] .picture { outline: 2px solid var(--selected); outline-offset: 2px; }
	.change:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
	/* 좁은 화면에서는 구간을 위의 고르개로 고른다. 덱 설정과 구간 밖의 변경만 아래에 남긴다 */
	@container (max-width: 52rem) {
		.list { position: static; order: 1; height: auto; overflow: visible; border-right: 0; }
		.list > * { border-top: 1px solid var(--border); padding-inline: var(--spacing-page); }
		.segments, .bare { display: none; }
	}
</style>
