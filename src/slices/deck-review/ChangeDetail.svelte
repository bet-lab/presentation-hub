<!-- 고른 구간. 지금과 바뀐 것을 나란히 또는 겹쳐 보이고, 멈춤점을 넘기면 두 쪽이 함께 넘어간다 -->
<script lang="ts">
	import Check from '@lucide/svelte/icons/check';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { resolve } from '$app/paths';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import ChangeNotes from './ChangeNotes.svelte';
	import ChangeValues from './ChangeValues.svelte';
	import { causeText, stopName } from './change-list.client.ts';
	import type { SegmentChange } from './changes.wire.ts';
	import PairPicture from './PairPicture.svelte';
	import PointPicture from './PointPicture.svelte';
	import type { ReviewView, Which } from './review-view.svelte.ts';

	let { view, row, name }: { view: ReviewView; row: SegmentChange; name: string } = $props();

	const TOUCH = '[@media(hover:none)]:h-11 [@media(hover:none)]:min-w-11';
	const ITEM = 'h-7 px-2.5 aria-checked:font-semibold [@media(hover:none)]:h-11';
	const title = { now: '라이브', next: '실험' };
	const missing = { now: '라이브에 없는 슬라이드입니다.', next: '실험에 없는 슬라이드입니다.' };
	let chosen = $state<'side' | 'over'>('side');
	let front = $state<Which>('next');
	let input = $state<HTMLTextAreaElement | null>(null);
	const active = $derived(view.picking);
	const held = $derived(view.reading ? view.reading.focus : view.focus);
	// 한쪽에만 있는 구간은 겹칠 것이 없다
	const mode = $derived(row.now && row.next ? chosen : 'side');
	const look = $derived(view.looks[row.id]);
	const about = $derived([
		causeText(row), look === 'same' ? '멈춘 장면은 같음' : typeof look === 'number' && look > 0 ? stopName(look) + '부터 다름' : ''
	].filter(Boolean).join(' · '));

	/** 발표 문서는 토큰이 있어야 자리를 읽는다. 연 창끼리 이어지지 않게 누를 때마다 새로 짓는다. */
	const token = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
	let session = $state.raw(token());
	const renew = () => { view.keep(); setTimeout(() => { session = token(); }); };
	function present(which: Which, at: number) {
		const [id, hash] = [view.deck?.id ?? '', `#s=${session}&at=${at}` as const];
		return which === 'now' ? resolve(`/decks/[id]/present${hash}`, { id }) : resolve(`/w/[name]/decks/[id]/present${hash}`, { name, id });
	}
</script>

{#snippet side(which: Which)}
	{@const item = row[which]}
	{@const canvas = view.deck?.canvas[which] ?? view.deck?.canvas.next ?? view.deck?.canvas.now}
	{@const ratio = canvas ? canvas.w + '/' + canvas.h : '16/9'}
	<figure class={{ behind: mode === 'over' && front !== which }} data-side={which}>
		<figcaption class="flex min-h-6 items-baseline justify-between gap-2 text-xs">
			<span class="font-semibold">{title[which]}{#if item}<span class="ml-1.5 font-normal text-muted-foreground tabular-nums">{item.number}번째</span>{/if}</span>
			{#if item}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- present() 가 resolve() 로 짓는다 -->
				<a class="text-muted-foreground underline underline-offset-4 hover:text-foreground [@media(hover:none)]:-my-3 [@media(hover:none)]:py-3" href={present(which, item.first + Math.min(view.stop, item.count - 1))}
					target="_blank" rel="noopener" aria-label={title[which] + ' 발표로 열기'} onclick={renew} onauxclick={renew}>발표로 열기</a>
			{/if}
		</figcaption>
		{#if item}
			<PairPicture pictures={view.pictures} src={view.address(row, which, view.stop)} name={title[which] + ' ' + view.titleOf(row)} {ratio} reopen={view.reopen} />
		{:else}
			<div class="grid w-full place-items-center bg-canvas p-3 ring-1 ring-stage-line" style:aspect-ratio={ratio} data-missing>
				<p class="text-center text-muted-foreground break-keep">{missing[which]}</p>
			</div>
		{/if}
	</figure>
{/snippet}

<section class="review" aria-label="고른 슬라이드" data-review={row.id}>
	<div class="pick">
		<!-- design-lint: arrow-only — 이전 바뀐 구간 -->
		<Button variant="outline" size="icon-lg" class={TOUCH} aria-label="이전 바뀐 슬라이드" disabled={view.waiting || view.position.first} onclick={() => view.step(-1)}><ChevronLeft /></Button>
		<select aria-label="바뀐 슬라이드 고르기" class="h-8 min-w-0 grow rounded-md border border-input bg-background px-2 text-xs focus-visible:ring-2 focus-visible:ring-ring [@media(hover:none)]:h-11"
			value={row.id} disabled={view.waiting} onchange={(event) => view.choose(event.currentTarget.value)}>
			{#each view.seen as item (item.id)}<option value={item.id}>{view.numberOf(item)} {view.titleOf(item)}</option>{/each}
			{#if view.folded.length}
				<optgroup label={`멈춘 장면이 같은 슬라이드 ${view.folded.length}장`}>
					{#each view.folded as item (item.id)}<option value={item.id}>{view.numberOf(item)} {view.titleOf(item)}</option>{/each}
				</optgroup>
			{/if}
		</select>
		<!-- design-lint: arrow-only — 다음 바뀐 구간 -->
		<Button variant="outline" size="icon-lg" class={TOUCH} aria-label="다음 바뀐 슬라이드" disabled={view.waiting || view.position.last} onclick={() => view.step(1)}><ChevronRight /></Button>
	</div>
	<div class="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
		<div class="min-w-0">
			<h2 class="text-base font-semibold wrap-anywhere">{view.titleOf(row)}</h2>
			<p class="text-xs text-muted-foreground break-keep">{about}</p>
			{#if row.both}<p class="text-xs font-medium text-warning">라이브에서도 고침</p>{/if}
		</div>
		<div class="flex flex-wrap items-center gap-x-3 gap-y-2">
			{#if view.stops > 1}
				<div class="flex items-center gap-1" role="group" aria-label="장면">
					<!-- design-lint: arrow-only — 이전 장면 -->
					<Button variant="outline" size="icon" class={TOUCH} aria-label="이전 장면" disabled={view.waiting || view.stop === 0} onclick={() => view.turn(-1)}><ChevronLeft /></Button>
					<span class="min-w-20 text-center text-xs tabular-nums" aria-live="polite">장면 {view.stop + 1} / {view.stops}</span>
					<!-- design-lint: arrow-only — 다음 장면 -->
					<Button variant="outline" size="icon" class={TOUCH} aria-label="다음 장면" disabled={view.waiting || view.stop === view.stops - 1} onclick={() => view.turn(1)}><ChevronRight /></Button>
				</div>
			{/if}
			{#if row.now && row.next && !active}
				<ToggleGroup.Root type="single" variant="outline" aria-label="보는 방법" bind:value={() => mode, (next) => { if (next === 'side' || next === 'over') chosen = next; view.keep(); }}>
					<ToggleGroup.Item value="side" class={ITEM}>{#if mode === 'side'}<Check aria-hidden="true" class="size-3.5" />{/if}나란히</ToggleGroup.Item>
					<ToggleGroup.Item value="over" class={ITEM}>{#if mode === 'over'}<Check aria-hidden="true" class="size-3.5" />{/if}겹쳐 보기</ToggleGroup.Item>
				</ToggleGroup.Root>
			{/if}
			{#if row.next}
				<Button variant="outline" class="[@media(hover:none)]:h-11" aria-keyshortcuts="R" aria-pressed={!!active} data-point-request
					disabled={!active && (!view.canPoint || !view.current(view.focus))}
					title={active ? '비교로 돌아가기 (Esc)' : '실험의 그림에서 고를 곳 표시 (R)'}
					onclick={() => active ? view.closePicker() : view.point()}>{active ? '가리키기 끝내기' : '가리켜 적기'}</Button>
			{/if}
		</div>
	</div>
	{#if row.behind}<p class="text-xs break-keep" data-behind>라이브에서 고친 내용은 이 그림에 없습니다. 합쳐도 그대로 남습니다.</p>{/if}
	{#if active}
		<div class="flex flex-wrap items-center gap-2 text-xs">
			{#if row.now}
				<ToggleGroup.Root type="single" variant="outline" aria-label="가리킬 그림"
					bind:value={() => active, (side) => { if (side === 'next' || side === 'now') view.point(side, undefined, view.reading); }}>
					<ToggleGroup.Item value="next" class={ITEM} disabled={view.waiting}>실험</ToggleGroup.Item>
					<ToggleGroup.Item value="now" class={ITEM} disabled={view.waiting || !held?.marks.length || (!!view.reading && !held?.reference)}>라이브 참고</ToggleGroup.Item>
				</ToggleGroup.Root>
			{:else}
				<strong>실험</strong>
			{/if}
			<span role="status" class="text-muted-foreground break-keep" aria-busy={view.waiting}>
				{#if view.reading}남긴 메모의 표시입니다.
				{:else if view.replacing}{view.pointing.markName(view.replacing)} 대신 가리킬 곳을 고르세요.
				{:else if active === 'now'}라이브에서 참고할 곳을 고르세요. 실험만 고칩니다.
				{:else}대상을 누르거나 영역을 드래그하세요.{/if}
			</span>
		</div>
		{#if view.picture}
			{#key JSON.stringify(view.picture)}<PointPicture {view} source={view.picture} {input} />{/key}
		{:else if view.picture === null}
			<div class="flex flex-wrap items-center gap-2 text-xs" role="alert">
				<p>가리킬 그림을 확인하지 못했습니다. 글은 그대로 있습니다.</p>
				<Button variant="outline" class={TOUCH} onclick={view.reload}>비교 다시 읽기</Button>
			</div>
		{:else}
			<p role="status" class="text-xs text-muted-foreground">그림의 판을 확인하고 있습니다.</p>
		{/if}
	{:else}
		{#if mode === 'over'}
			<div class="flex flex-wrap items-center gap-2 text-xs">
				<ToggleGroup.Root type="single" variant="outline" aria-label="보이는 쪽" bind:value={() => front, (next) => { if (next === 'now' || next === 'next') front = next; }}>
					<ToggleGroup.Item value="now" class={ITEM}>{#if front === 'now'}<Check aria-hidden="true" class="size-3.5" />{/if}{title.now}</ToggleGroup.Item>
					<ToggleGroup.Item value="next" class={ITEM}>{#if front === 'next'}<Check aria-hidden="true" class="size-3.5" />{/if}{title.next}</ToggleGroup.Item>
				</ToggleGroup.Root>
				<span class="text-muted-foreground break-keep">그림을 누르면 라이브와 실험이 번갈아 보입니다.</span>
			</div>
		{/if}
		<div class={['pair', mode]} data-pair={mode}>
			{@render side('now')}
			{@render side('next')}
			{#if mode === 'over'}
				<button type="button" class="flip" aria-label={front === 'now' ? '실험 보기' : '라이브 보기'} onclick={() => { front = front === 'now' ? 'next' : 'now'; }}></button>
			{/if}
		</div>
		{#if view.values.length}<ChangeValues values={view.values} />{/if}
	{/if}
	<ChangeNotes {view} bind:input />
</section>

<style>
	.review :global([role="radio"][aria-checked="true"]) {
		background: var(--selected);
		color: var(--selected-foreground);
	}
	.review { display: grid; grid-template-columns: minmax(0, 1fr); align-content: start; min-width: 0; gap: 0.875rem; padding: 0.875rem var(--spacing-page) 2rem; }
	.pick { display: none; }
	.pair { position: relative; display: grid; gap: 1rem; }
	.pair.side { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	.pair.over > figure { grid-area: 1 / 1; }
	.pair.over .behind { visibility: hidden; }
	figure { min-width: 0; margin: 0; }
	.flip { position: absolute; inset: 1.5rem 0 0; cursor: pointer; }
	.flip:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
	@container (max-width: 52rem) {
		.pick { display: flex; gap: 0.5rem; }
	}
	@container (max-width: 40rem) {
		.pair.side { grid-template-columns: minmax(0, 1fr); }
	}
</style>
