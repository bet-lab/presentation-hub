<!-- 고른 슬라이드를 있는 덱에 넣는 창. 덱과 넣을 위치를 고른다. 저장은 덱마다 한 번이다. -->
<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { showFailure } from '$hub-ui/parts/failure-toast.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import Choice from './Choice.svelte';
	import { ratioName } from './deck-ratio.client.ts';
	import InspectorChoice from './InspectorChoice.svelte';
	import { matchesSearch } from './segment-list.client.ts';
	import { placeOf, RECEIVER_CHANGED, type Receiver } from './segment-send.client.ts';
	import { addSlides, openTarget } from './slide-change.client.ts';
	import type { Slide } from './slide-find.client.ts';
	import type { SlideDeckJson } from './slide-list.wire.ts';
	import { alikeDecks, themedSlides } from './slide-view.client.ts';
	import { announceAdded, type SlideSpace } from './slide-work.svelte.ts';
	import ThemedSlides from './ThemedSlides.svelte';

	let { decks, space, added }: {
		/** 최근에 고친 덱부터 */
		decks: readonly SlideDeckJson[];
		space: SlideSpace;
		/** 넣기를 마쳤다 */
		added(): void;
	} = $props();
	const uid = $props.id();
	const life = new AbortController();

	let shown = $state(false);
	let slides = $state.raw<readonly Slide[]>([]);
	let filter = $state('');
	let to = $state<string | null>(null);
	let receiver = $state.raw<Receiver | null>(null);
	let opening = $state(false);
	let place = $state('last');
	let redraw = $state(false);
	let busy = $state(false);
	let issue = $state('');
	let opener: HTMLElement | null = null;
	let turn = new AbortController();

	/** 고른 덱은 검색에 맞지 않아도 남긴다. 보이지 않는 덱에 넣지 않는다. */
	const rows = $derived(decks.filter((deck) => deck.id === to || matchesSearch(filter, deck.title, deck.id)));
	const alike = $derived(alikeDecks(decks));
	const listed = $derived(decks.find(({ id }) => id === to));
	const target = $derived(receiver?.deck ?? listed);
	/** 넣을 위치. 제목은 목록의 것을 쓰고, 그 뒤에 생긴 슬라이드는 번호로만 부른다 */
	const places = $derived.by(() => {
		if (!receiver) return [{ value: 'last', label: '맨 뒤' }];
		const titles = new Map(listed?.slides.map(({ id, title }) => [id, title]));
		return [
			{ value: 'first', label: '맨 앞' },
			...receiver.deck.segments.slice(0, -1).map(({ id }, index) => ({
				value: 'after:' + id, label: `${index + 1}번${titles.has(id) ? ` 「${titles.get(id)}」` : ''} 뒤`
			})),
			{ value: 'last', label: '맨 뒤' }
		];
	});
	const reshaped = $derived(!!target && slides.some(({ deck }) => deck.canvas.h !== target.canvas.h));
	const restyled = $derived(!!target && slides.some(({ deck }) => deck.id !== target.id && deck.theme !== target.theme));
	const ready = $derived(!!receiver && places.some(({ value }) => value === place));

	export function show(chosen: readonly Slide[], from: HTMLElement | null) {
		if (!chosen.length) return;
		slides = chosen;
		opener = from;
		filter = issue = '';
		to = receiver = null;
		redraw = opening = false;
		shown = true;
	}

	async function choose(id: string) {
		turn.abort();
		turn = new AbortController();
		const signal = AbortSignal.any([turn.signal, life.signal]);
		to = id;
		receiver = null;
		issue = '';
		place = 'last';
		opening = true;
		const read = await openTarget(id, signal, space);
		if (signal.aborted) return;
		opening = false;
		if (read.ok) receiver = { ...read.receiver, since: decks.find((deck) => deck.id === id)?.since };
		else issue = read.message;
	}

	function close() {
		turn.abort();
		shown = false;
	}

	async function send() {
		if (!shown || !receiver || !ready || busy) return;
		const { id, title } = receiver.deck;
		issue = '';
		busy = true;
		const result = await addSlides({ slides, receiver, place: placeOf(place), redraw: reshaped && redraw }, life.signal, space);
		busy = false;
		switch (result.state) {
			case 'added':
				close();
				announceAdded(result.added, space);
				added();
				return;
			case 'stale':
				receiver = result.receiver;
				if (!places.some(({ value }) => value === place)) place = '';
				issue = RECEIVER_CHANGED;
				break;
			case 'failed':
				issue = result.message;
				break;
			case 'unclear':
				close();
				showFailure(result.message, () => space.openDeck(id), '덱 열기');
				return;
		}
		// 떠난 뒤에는 까닭을 적을 창이 없다.
		if (life.signal.aborted) showFailure(`「${title}」 덱에 넣지 못했습니다. ${issue}`, () => space.openDeck(id), '덱 열기');
	}

	onDestroy(() => life.abort());
</script>

<Dialog.Root bind:open={() => shown, (next) => { if (!next && !busy) close(); }}>
	<Dialog.Content closable={false} class="{Dialog.STEADY} grid grid-rows-[auto_minmax(0,1fr)_auto] gap-4 sm:max-w-md" data-slide-add aria-busy={busy}
		onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(() => { if (opener?.isConnected) opener.focus(); }); }}>
		<Dialog.Header>
			<Dialog.Title>슬라이드 {slides.length}장을 덱에 넣기</Dialog.Title>
		</Dialog.Header>
		<div class="-mx-1 grid content-start gap-3 overflow-y-auto px-1 text-xs">
			<div class="grid gap-1.5">
				<Input type="search" aria-label="덱 검색" placeholder="덱 검색" disabled={busy} bind:value={filter} />
				<!-- 검색해 줄이 바뀌어도 아래의 단추가 밀리지 않게 높이를 하나로 둔다. -->
				<div class="h-52 overflow-y-auto rounded-md border" role="radiogroup" aria-label="넣을 덱">
					{#each rows as deck (deck.id)}
						<label class="flex min-h-10 cursor-pointer items-center gap-2 border-b px-2.5 py-1.5 last:border-b-0 hover:bg-accent has-checked:bg-accent has-checked:font-semibold [@media(hover:none)]:min-h-11">
							<input type="radio" name={uid + '-deck'} value={deck.id} checked={to === deck.id} disabled={busy}
								onchange={() => void choose(deck.id)} class="accent-primary" />
							<span class="min-w-0 flex-1" title={deck.title + ' · ' + deck.id}>
								<span class="block truncate">{deck.title}</span>
								{#if alike.has(deck.id)}<span class="block truncate text-2xs font-normal text-muted-foreground">{deck.id}</span>{/if}
							</span>
							<span class="shrink-0 text-2xs font-normal tabular-nums text-muted-foreground">{ratioName(deck.canvas)} · 슬라이드 {receiver?.deck.id === deck.id ? receiver.deck.segments.length : deck.slides.length}장</span>
						</label>
					{:else}
						<p class="p-3 text-muted-foreground" role="status">맞는 덱이 없습니다.</p>
					{/each}
				</div>
			</div>
			<!-- 덱을 고르기 전에도 자리를 두어, 고르는 동안 아래의 단추가 밀리지 않는다. -->
			<div data-slide-place>
				<InspectorChoice label="넣을 위치" disabled={busy || !receiver} options={places} value={place} fallback="위치를 고르세요"
					choose={(next) => { place = next; issue = ''; return ''; }} />
			</div>
			{#if target && reshaped}
				<div class="grid gap-1" data-slide-fit>
					<span class="font-medium">이 덱은 {ratioName(target.canvas)}입니다</span>
					<ToggleGroup.Root type="single" variant="outline" class="w-full" aria-label="비율이 다른 슬라이드" disabled={busy}
						bind:value={() => redraw ? 'redraw' : 'keep', (next) => { if (next) redraw = next === 'redraw'; }}>
						<Choice value="keep">모양 그대로</Choice>
						<Choice value="redraw">다시 그리기</Choice>
					</ToggleGroup.Root>
				</div>
			{/if}
			{#if target}
				{#if restyled}<p class="text-muted-foreground">글꼴과 색은 이 덱의 테마로 바뀝니다.</p>{/if}
				<ThemedSlides theme={target.theme} language={target.language} workspace={space.workspace} slides={themedSlides(slides.filter(({ deck }) => deck.id !== target.id), space.workspace)} />
			{/if}
			{#if issue}<p role="alert" class="break-words text-destructive">{issue}</p>{/if}
			{#if to && !receiver && !opening}
				<Button variant="outline" size="sm" class="justify-self-start" onclick={() => { if (to) void choose(to); }}>덱 다시 읽기</Button>
			{/if}
		</div>
		<Dialog.Footer>
			<Button variant="outline" disabled={busy} onclick={close}>취소</Button>
			<!-- 끄면 초점을 잃으므로 넣는 동안에도 켜 둔다. 다시 눌러도 받지 않는다. -->
			<Button disabled={!ready && !busy} aria-disabled={busy || undefined} onclick={send}>{busy ? '넣는 중' : '넣기'}</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
