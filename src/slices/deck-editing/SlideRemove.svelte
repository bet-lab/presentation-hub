<!--
	고른 슬라이드를 덱에서 지우기 전에 묻는 창. 한 덱에만 있고 딸린 버전도 없으면 묻지 않고 바로 지운다. 지운 뒤에는 알림에서 한 번에
	되돌린다.
-->
<script lang="ts">
	import { tick } from 'svelte';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import Choice from './Choice.svelte';
	import type { FoundSlide, Slide } from './slide-find.client.ts';
	import { deleteSlides, type SlideSpace } from './slide-work.svelte.ts';

	let { space, removing }: { space: SlideSpace; /** 지우기 시작했다 */ removing(): void } = $props();

	let shown = $state(false);
	let found = $state.raw<readonly FoundSlide[]>([]);
	let every = $state(false);
	let opener: HTMLElement | null = null;

	/** 덱마다 지울 슬라이드. every면 내용이 같은 것을 모두 센다 */
	function targets(chosen: readonly FoundSlide[], all: boolean): Slide[] {
		const slides = all ? chosen.flatMap(({ places }) => places) : chosen.map(({ slide }) => slide);
		return [...new Map(slides.map((slide) => [slide.key, slide])).values()];
	}
	const own = $derived(targets(found, false));
	const same = $derived(targets(found, true));
	const chosen = $derived(every ? same : own);
	const decks = $derived([...Map.groupBy(chosen, ({ deck }) => deck).entries()]);
	const kept = $derived(chosen.reduce((sum, slide) => sum + (slide.kept ?? 0), 0));

	export function show(slides: readonly FoundSlide[], from: HTMLElement | null) {
		if (!slides.length) return;
		const one = targets(slides, false);
		if (targets(slides, true).length === one.length && new Set(one.map(({ deck }) => deck.id)).size === 1 && !one.some((slide) => slide.kept)) {
			remove(one);
			return;
		}
		found = slides;
		every = false;
		opener = from;
		shown = true;
	}

	function remove(slides: readonly Slide[]) {
		shown = false;
		removing();
		void deleteSlides(slides, space);
	}
</script>

<Dialog.Root bind:open={shown}>
	<Dialog.Content closable={false} class="max-h-[90dvh] overflow-y-auto sm:max-w-md" data-slide-remove
		onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(() => { if (opener?.isConnected) opener.focus(); }); }}>
		<Dialog.Header>
			<Dialog.Title>슬라이드 {chosen.length}장 삭제</Dialog.Title>
		</Dialog.Header>
		<div class="grid gap-3 text-xs">
			{#if same.length > own.length}
				<div class="grid gap-1.5">
					<span class="font-medium">내용이 같은 슬라이드가 {same.length - own.length}장 더 있습니다</span>
					<ToggleGroup.Root type="single" variant="outline" class="w-full" aria-label="삭제할 범위"
						bind:value={() => every ? 'every' : 'own', (next) => { if (next) every = next === 'every'; }}>
						<Choice value="own">고른 {own.length}장만</Choice>
						<Choice value="every">같은 것까지 {same.length}장</Choice>
					</ToggleGroup.Root>
				</div>
			{/if}
			<ul class="max-h-52 overflow-y-auto rounded-md border" aria-label="삭제할 슬라이드가 있는 덱">
				{#each decks as [deck, slides] (deck.id)}
					<li class="grid gap-0.5 border-b px-2.5 py-1.5 last:border-b-0">
						<span class="flex min-w-0 gap-2"><span class="min-w-0 flex-1 truncate font-medium" title={deck.title}>{deck.title}</span><span class="shrink-0 tabular-nums text-muted-foreground">{slides.length}장</span></span>
						<span class="line-clamp-2 text-2xs tabular-nums text-muted-foreground">{slides.map(({ index }) => index + 1).sort((a, b) => a - b).join(', ')}번</span>
					</li>
				{/each}
			</ul>
			{#if kept}<p class="text-muted-foreground">쓰지 않는 버전 {kept}개도 함께 삭제됩니다. 되돌리면 함께 돌아옵니다.</p>{/if}
		</div>
		<Dialog.Footer>
			<Button variant="outline" onclick={() => { shown = false; }}>취소</Button>
			<Button variant="destructive" onclick={() => remove(chosen)}>삭제</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
