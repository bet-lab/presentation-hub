<script lang="ts">
	/** 다른 덱의 슬라이드를 그림으로 보고 골라 이 덱에 넣는 창. 좁은 화면에서는 덱을 고른 뒤에 슬라이드가 나온다. */
	import { onDestroy, tick } from 'svelte';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Select from '$hub-ui/ui/select/index.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import Choice from './Choice.svelte';
	import { madeWith, ratioName } from './deck-ratio.client.ts';
	import type { EditorPart } from './editor.client.ts';
	import { keepFocus } from './keep-focus.client.ts';
	import type { DeckSaveState } from './save.client.ts';
	import { bringSlides, broughtTerms, firstPlace, notNow, spotIn } from './segment-import.client.ts';
	import { createSource } from './segment-import.svelte.ts';
	import { copiedSections } from './sections.client.ts';
	import { currentDeck, placeOf, placesIn, type DeckChoice } from './segment-send.client.ts';
	import SourceDecks from './SourceDecks.svelte';
	import SourceSlides from './SourceSlides.svelte';
	import { themedShot } from './take-view.client.ts';
	import ThemedSlides from './ThemedSlides.svelte';

	let { view, actions, save, toSlide }: EditorPart & {
		save: DeckSaveState;
		/** 지금 슬라이드로 초점을 옮긴다 */
		toSlide(): void;
	} = $props();
	const source = createSource(actions);
	onDestroy(source.stop);
	let shown = $state(false);
	let place = $state('last');
	let redraw = $state(false);
	let done = false;
	let opener: HTMLElement | null = null;
	let heading = $state<HTMLElement>();
	let side = $state<HTMLElement>();
	let slides = $state<HTMLElement>();
	let foot = $state<HTMLElement>();
	let panel = $state<HTMLElement | null>(null);
	/** 창을 연 뒤에 지난 판이 나타나도 자리와 안내는 지금 판의 것이다 */
	const now = $derived(currentDeck(view));
	const places = $derived(placesIn({ deck: now, generation: view.generation }));
	/** 창을 연 동안 그 자리의 슬라이드가 없어졌으면 비어 있다. 다른 자리에 넣지 않게 다시 고르게 한다 */
	const spot = $derived(spotIn(places, place, now));
	$effect(() => {
		// 「맨 뒤」로 바뀌어 보인 자리는 그 뒤에 슬라이드가 더 생겨도 맨 뒤다.
		if (spot) place = spot.value;
	});
	const { deck, picked } = $derived(source);
	/** 넣을 수 없는 까닭. 저장이 풀리면 창을 닫지 않고 이어서 넣는다 */
	const blocked = $derived(notNow(view, save) || (spot ? '' : '넣을 자리로 고른 슬라이드가 삭제되었습니다. 넣을 위치를 다시 고르세요.'));
	const terms = $derived(deck && picked.length ? broughtTerms(deck, picked, now) : null);
	const notes = $derived(terms ? [
		terms.theme && `글꼴과 색은 이 덱의 테마(${now.theme})로 바뀝니다.`,
		terms.letters && '글자 크기, 글꼴, 굵기는 이 덱을 따릅니다.',
		terms.frame && '쪽 번호와 출처 표시는 이 덱을 따릅니다.',
		terms.linked && `이어진 슬라이드 ${terms.linked}장 가운데 일부입니다.`,
		terms.spare && `쓰는 버전만 옵니다. 쓰지 않는 버전 ${terms.spare}개는 원래 덱에 남습니다.`
	].filter(Boolean).join(' ') : '');
	const wide = () => matchMedia('(min-width: 40rem)').matches;

	export function open(from: HTMLElement) {
		place = firstPlace(actions.current());
		opener = from;
		redraw = done = false;
		shown = true;
		void read();
	}

	/** 넓은 창은 첫 덱을 펴 둔다. 좁은 창에서는 덱 목록이 첫 화면이다. */
	async function read() {
		const [first] = await source.readDecks() ?? [];
		if (first && wide()) await source.open(first);
	}

	/** 좁은 창에서는 누른 단추가 숨는다. 새로 나온 화면의 첫머리로 초점을 옮겨 자리를 잃지 않게 한다. */
	async function choose(choice: DeckChoice) {
		void source.open(choice);
		if (wide()) return;
		await tick();
		heading?.focus();
	}

	/** 누른 「다시 읽기」가 사라지므로 덱 제목이 초점을 받는다. */
	function again() {
		if (source.at) void source.open(source.at);
		heading?.focus();
	}

	async function leave() {
		const from = source.at?.id;
		source.leave();
		await tick();
		[...side?.querySelectorAll<HTMLElement>('[data-source-deck]') ?? []].find((row) => row.dataset.sourceDeck === from)?.focus();
	}

	$effect(() => {
		// 창이 좁아지면 덱 목록과 슬라이드 가운데 하나만 남는다. 숨은 것에 있던 초점은 남은 쪽의 첫머리로 간다.
		if (panel && slides && foot) return keepFocus(panel, [slides, foot], () => source.at ? heading : side?.querySelector('input'));
	});

	/** 창을 연 단추로 돌아간다. 저장이 잠겨 꺼졌거나 사라졌으면 지금 슬라이드가 초점을 받는다. */
	function back() {
		if (opener?.isConnected && !opener.matches(':disabled')) opener.focus();
		else toSlide();
	}

	function bring() {
		// 닫히는 동안에도 단추는 눌린다. 빠르게 두 번 눌러도 한 번만 넣는다.
		if (!shown || !deck || blocked) return;
		// 넣지 못한 까닭은 편집기가 알린다. 창에 가려지지 않게 함께 닫는다.
		done = bringSlides(actions, deck, picked, { place: placeOf(place), redraw: redraw && !!terms?.reshaped });
		shown = false;
	}
</script>

<Dialog.Root bind:open={shown}>
	<!-- 덱을 바꾸거나 그림이 와도 창과 아래의 단추가 움직이지 않게 높이를 하나로 둔다.
	     칸의 폭도 창에 묶는다. 묶지 않으면 넣을 자리의 긴 제목이 창보다 넓어져 넣기 단추를 화면 밖으로 민다.
	     휴대폰을 가로로 든 만큼 낮은 화면에서는 슬라이드 한 줄의 자리를 남기고 창 전체를 굴린다.
	     위에 알림이 떠 있는 동안에는 위쪽만 줄인다. 아래의 단추는 제자리에 있고, 낮은 화면에서도 밖으로 밀리지 않는다.
	     닫히는 동안에 한 번 더 누르면 새 슬라이드로 옮긴 초점을 빼앗기므로 누름이 초점을 옮기지 않게 한다. -->
	<Dialog.Content bind:ref={panel} closable={false} data-import-dialog
		class="h-[min(44rem,100dvh-2rem,50dvh+22rem-var(--toast-room,0px))] grid-cols-1 grid-rows-[auto_minmax(max(8rem,12rem-var(--toast-room,0px)),1fr)_auto] gap-0 overflow-y-auto overscroll-contain p-0 sm:max-w-[min(64rem,calc(100%-2rem))]"
		onmousedown={(event) => { if (!shown) event.preventDefault(); }}
		onCloseAutoFocus={(event) => { event.preventDefault(); source.stop(); if (done) toSlide(); else back(); }}>
		<Dialog.Header class="border-b px-4 py-3">
			<Dialog.Title>다른 덱에서 슬라이드 가져오기</Dialog.Title>
		</Dialog.Header>
		<div class="grid min-h-0 grid-cols-1 text-xs sm:grid-cols-[15rem_minmax(0,1fr)]">
			<div class={['flex min-h-0 flex-col gap-2 px-4 pt-3 sm:border-r', source.at && 'max-sm:hidden']} bind:this={side}><SourceDecks {source} choose={(choice) => void choose(choice)} retry={() => void read()} /></div>
			<div class={['flex min-h-0 min-w-0 flex-col', !source.at && 'max-sm:hidden']}>
				<div class="flex min-h-12 items-center gap-1 px-4 pt-2">
					<!-- design-lint: arrow-only — 덱 목록으로 돌아가는 글 없는 뒤로 단추 -->
					<Button variant="ghost" size="icon-sm" class="-ml-2 sm:hidden [@media(hover:none)]:size-11" aria-label="덱 목록으로" title="덱 목록으로" onclick={() => void leave()}><ChevronLeft aria-hidden="true" /></Button>
					<h3 class="min-w-0 truncate text-sm font-semibold outline-none" tabindex="-1" title={source.at?.title} bind:this={heading}>{source.at?.title ?? ''}</h3>
					<Button variant="ghost" size="sm" class="ml-auto" disabled={!deck?.segments.length} onclick={source.all}>{picked.length && picked.length === deck?.segments.length ? '모두 해제' : '모두 선택'}</Button>
				</div>
				<div class="@container min-h-0 flex-1 overflow-y-auto px-4 pt-1 pb-4" data-list-scroll bind:this={slides}><SourceSlides {view} {source} {again} /></div>
			</div>
		</div>
		<div class="grid grid-cols-1 gap-3 border-t px-4 py-3 text-xs" data-slot="dialog-footer" bind:this={foot}>
			{#if deck && terms && Object.values(terms).some(Boolean)}
				<div class="flex flex-wrap items-center gap-x-4 gap-y-2" data-import-terms>
					{#if terms.reshaped}
						<div class="flex flex-wrap items-center gap-2 max-sm:w-full">
							<span class="font-medium">{madeWith(ratioName(deck.canvas))} 슬라이드</span>
							<ToggleGroup.Root type="single" variant="outline" class="max-sm:flex-1" aria-label="비율이 다른 슬라이드"
								bind:value={() => redraw ? 'redraw' : 'keep', (next) => { if (next) redraw = next === 'redraw'; }}>
								<Choice value="keep">모양 그대로</Choice>
								<Choice value="redraw">다시 그리기</Choice>
							</ToggleGroup.Root>
						</div>
					{/if}
					{#if notes}<p class="min-w-0 text-muted-foreground">{notes}</p>{/if}
				</div>
			{/if}
			{#if deck && picked.length && now.sections}<p class="wrap-anywhere">{copiedSections(now, deck.segments.filter((row) => picked.includes(row.id)))}</p>{/if}
			{#if deck && picked.length}
				<ThemedSlides theme={now.theme} language={now.language} workspace={view.workspace} slides={deck.segments.filter(({ id }) => picked.includes(id)).map((segment) => ({
					key: segment.id, theme: deck.theme, language: deck.language, canvas: deck.canvas,
					shot: (theme, lang) => themedShot({ deck, generation: view.generation, stored: { deck }, workspace: view.workspace }, segment, theme, lang)
				}))} />
			{/if}
			{#if blocked}<p class="text-warning" data-import-blocked>{blocked}</p>{/if}
			<div class="flex flex-wrap items-center gap-2">
				<Select.Root type="single" bind:value={place}>
					<Select.Trigger class={['w-60 max-sm:w-full [@media(hover:none)]:h-11!', !source.at && 'max-sm:hidden']} aria-label="넣을 위치">
						<span class="truncate">{spot ? spot.label + '에 넣기' : '넣을 위치를 고르세요'}</span>
					</Select.Trigger>
					<Select.Content align="start" class="max-w-(--bits-select-anchor-width) sm:max-w-96">
						{#each places as { value, label } (value)}
							<Select.Item {value} {label} class="pr-8 [&>span:last-child]:min-w-0 [@media(hover:none)]:min-h-11"><span class="truncate">{label}</span></Select.Item>
						{/each}
					</Select.Content>
				</Select.Root>
				<div class="ml-auto flex gap-2 max-sm:w-full max-sm:*:flex-1">
					<Button variant="outline" onclick={() => { shown = false; }}>취소</Button>
					<!-- 고른 뒤에 넣을 수 없게 되어도 단추를 끄지 않는다. 끄면 여기 있던 초점을 잃고, 풀려도 돌아오지 않는다. -->
					<Button class={['min-w-24 aria-disabled:pointer-events-none aria-disabled:opacity-50', !source.at && 'max-sm:hidden']}
						disabled={!picked.length} aria-disabled={!!blocked || undefined} onclick={bring}>{picked.length ? picked.length + '장 넣기' : '넣기'}</Button>
				</div>
			</div>
		</div>
		<!-- 고른 수와 안내는 화면에서 바뀔 뿐이라 화면 낭독기에는 따로 알린다. -->
		<p class="sr-only" role="status">{picked.length ? `슬라이드 ${picked.length}장을 골랐습니다.` : deck ? `${deck.title}, 슬라이드 ${deck.segments.length}장` : ''}</p>
		<p class="sr-only" role="status">{notes}</p>
		<p class="sr-only" role="status">{blocked}</p>
	</Dialog.Content>
</Dialog.Root>
