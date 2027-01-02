<!-- 고른 슬라이드를 크게 보는 창. 연 자리의 차례대로 넘기고, 이 슬라이드가 있는 덱과 노트를 함께 보인다. -->
<script lang="ts">
	import Play from '@lucide/svelte/icons/play';
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { FoundSlide, Slide } from './slide-find.client.ts';
	import { ALL_SKIPPED } from './output.client.ts';
	import { presentUrl, startFrom, startGuidance } from './present-link.client.ts';
	import { slideShot } from './slide-view.client.ts';
	import SlidePicture from './SlidePicture.svelte';

	let { workspace, editUrl, picked, writable, closed, pick, add, remove, copy }: {
		workspace: string | undefined;
		/** 그 슬라이드를 연 편집 화면의 주소 */
		editUrl(slide: Slide): string;
		/** 고른 슬라이드인지 */
		picked(slide: Slide): boolean;
		writable: boolean;
		/** 닫을 때 보던 슬라이드 */
		closed(slide: Slide): void;
		pick(slide: Slide): void;
		add(slide: Slide): void;
		remove(found: FoundSlide): void;
		copy(slide: Slide): void;
	} = $props();

	let list = $state.raw<readonly FoundSlide[]>([]);
	let at = $state(0);
	let open = $state(false);
	const now = $derived<FoundSlide | undefined>(list[at]);
	const slide = $derived(now?.slide);
	const near = $derived([list[at + 1], list[at - 1]].flatMap((found) => found ? [found.slide] : []));

	export function show(slides: readonly FoundSlide[], index: number) {
		list = slides;
		at = index;
		open = true;
	}

	export function hide() {
		open = false;
	}

	/** 목록을 다시 받았으면 같은 슬라이드의 새 내용을 보인다. 없어진 것은 보던 모습으로 남는다 */
	export function renew(find: (key: string) => FoundSlide | undefined) {
		if (open) list = list.map((found) => find(found.slide.key) ?? found);
	}

	const step = (by: number) => { at = Math.min(list.length - 1, Math.max(0, at + by)); };

	function keys(event: KeyboardEvent) {
		if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
		if (event.key === 'ArrowRight') step(1);
		else if (event.key === 'ArrowLeft') step(-1);
		else return;
		event.preventDefault();
	}

	/** 목록의 정렬과 무관하게 원래 덱에서 이 장의 첫 장면으로 간다. */
	function present(place: Slide, start: number) {
		const at = place.deck.slides.slice(0, start).reduce((total, item) => total + 1 + item.stops, 0);
		window.open(presentUrl(place.deck.id, workspace, at), '_blank', 'noopener');
	}

	const HEAD = 'mb-1 font-medium';
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="max-h-[95dvh] max-w-[min(76rem,calc(100vw-2rem))] grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0 sm:max-w-[min(76rem,calc(100vw-2rem))]"
		onkeydown={keys} onCloseAutoFocus={(event) => { event.preventDefault(); if (slide) closed(slide); }} data-slide-viewer>
		{#if now && slide}
			<div class="flex min-h-13 items-center gap-1 border-b py-2 pr-14 pl-4">
				<Dialog.Title class="min-w-0 truncate" title={slide.title}>{slide.title}</Dialog.Title>
				<span class="ml-2 shrink-0 text-muted-foreground tabular-nums" role="status">{at + 1} / {list.length}</span>
				<div class="ml-auto flex shrink-0 gap-1">
					<!-- 끝에 이르러 꺼지면 초점이 사라져 방향키가 듣지 않는다 -->
					<!-- design-lint: arrow-only — 이전 슬라이드로 넘기는 단추. 이름은 aria-label 이 말한다 -->
					<Button variant="ghost" size="icon-sm" class="[@media(hover:none)]:min-w-11" aria-label="이전 슬라이드" aria-disabled={at === 0 || undefined} onclick={() => step(-1)}><ChevronLeftIcon aria-hidden="true" /></Button>
					<!-- design-lint: arrow-only — 다음 슬라이드로 넘기는 단추. 이름은 aria-label 이 말한다 -->
					<Button variant="ghost" size="icon-sm" class="[@media(hover:none)]:min-w-11" aria-label="다음 슬라이드" aria-disabled={at === list.length - 1 || undefined} onclick={() => step(1)}><ChevronRightIcon aria-hidden="true" /></Button>
				</div>
			</div>
			<div class="grid min-h-0 grid-cols-[minmax(0,1fr)] overflow-y-auto md:grid-cols-[minmax(0,1fr)_18rem] md:overflow-hidden">
				<div class="self-start bg-canvas p-4 max-md:p-2 md:self-stretch">
					{#key slide.key}<SlidePicture shot={slideShot(slide, workspace)} canvas={slide.deck.canvas} />{/key}
				</div>
				<div class="flex min-h-0 min-w-0 flex-col gap-4 p-4 md:max-h-[calc(95dvh-3.5rem)] md:overflow-y-auto md:border-l">
					<div>
						<h3 class={HEAD}>이 슬라이드가 있는 덱</h3>
						<ul class="grid gap-3">
							{#each now.places as place (place.key)}
								{const title = $derived(place.deck.title + ' · ' + (place.index + 1) + '번')}
								{const start = $derived(startFrom(place.deck.slides, place.index))}
								<li class="grid min-w-0 gap-1.5">
									<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- editUrl 이 resolve() 로 짓는다 -->
									<a href={editUrl(place)} class="flex min-w-0 items-center gap-2 rounded-sm hover:underline focus-visible:ring-2 focus-visible:ring-ring">
										<span class="line-clamp-2 min-w-0 text-muted-foreground">{title}</span>
										<span class="ml-auto shrink-0 text-xs font-medium underline underline-offset-4">덱 편집</span>
									</a>
									{#if place.skip}
										<p class="text-xs break-keep wrap-anywhere">{start < 0 ? ALL_SKIPPED : startGuidance(place.index, start, place.deck.slides[start].title)}</p>
									{/if}
									<Button variant="outline" disabled={start < 0} class="w-full gap-1 [@media(hover:none)]:min-h-11"
										aria-label={'여기부터 슬라이드 쇼 · ' + title + ' (새 탭)'} onclick={() => present(place, start)}>
										<Play aria-hidden="true" />여기부터 슬라이드 쇼
									</Button>
								</li>
							{/each}
						</ul>
					</div>
					<div class="grid gap-2">
						{#if writable}<Button onclick={() => add(slide)}>덱에 넣기</Button>{/if}
						<Button variant="outline" aria-pressed={picked(slide)} onclick={() => pick(slide)}>{picked(slide) ? '고르기 해제' : '여러 장 고르기'}</Button>
					</div>
					{#if slide.notes.length}
						<div>
							<h3 class={HEAD}>노트</h3>
							{#each slide.notes as note, index (index)}<p class="text-muted-foreground not-last:mb-1.5">{note}</p>{/each}
						</div>
					{/if}
					<div class="mt-auto grid gap-2">
						<Button variant="ghost" onclick={() => copy(slide)}>에이전트용 주소 복사</Button>
						{#if writable}<Button variant="ghost" class="text-destructive hover:text-destructive" onclick={() => remove(now)}>삭제</Button>{/if}
					</div>
				</div>
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>

<!-- 넘기면 곧 보일 그림을 먼저 받는다 -->
{#if open}
	<div class="hidden">
		{#each near as next (next.key)}<SlidePicture shot={slideShot(next, workspace)} canvas={next.deck.canvas} />{/each}
	</div>
{/if}
