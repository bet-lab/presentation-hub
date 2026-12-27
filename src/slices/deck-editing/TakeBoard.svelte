<!-- 버전이 있는 슬라이드를 한 쪽에 이어 놓고 모든 버전을 함께 보인다. 삭제할 버전을 훑어 고르는 데 쓴다. -->
<script lang="ts">
	import { onMount, tick } from 'svelte';
	import ImageOff from '@lucide/svelte/icons/image-off';
	import Play from '@lucide/svelte/icons/play';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { EditorPart } from './editor.client.ts';
	import SlidePicture from './SlidePicture.svelte';
	import type { TakeMarking } from './take-marks.svelte.ts';
	import type { TakePlayback } from './take-playback.svelte.ts';
	import { shotOf, undrawable } from './take-view.client.ts';
	import TakeLabel from './TakeLabel.svelte';
	import TakePlayer from './TakePlayer.svelte';
	import TakeRemovalNote from './TakeRemovalNote.svelte';
	import TakeSteps from './TakeSteps.svelte';

	let { view, actions, play, marks, now, live, use, look, seen, watch }: EditorPart & {
		play: TakePlayback; marks: TakeMarking;
		/** 주소가 가리키는 슬라이드 */
		now: string | null;
		/** 움직여 보는 슬라이드 */
		live: string | null;
		use(segment: string, take: string): void;
		/** 그 버전을 크게 본다 */
		look(segment: string, take: string): void;
		/** 굴려서 맨 위에 온 슬라이드 */
		seen(segment: string): void;
		watch(segment: string | null): void;
	} = $props();
	let box = $state<HTMLElement>();
	const canvas = $derived(view.deck.canvas);
	const slideOf = (id: string) => box?.querySelector<HTMLElement>('[data-board-slide="' + CSS.escape(id) + '"]');

	/** 굴린 자리. 좁은 화면에서는 상자가 아니라 문서가 구르므로 첫 슬라이드가 놓인 높이로 잰다 */
	const place = () => Math.round(box?.firstElementChild?.getBoundingClientRect().top ?? 0);
	/** 스스로 굴려 놓은 자리. 덱의 끝이면 그 슬라이드가 맨 위까지 오지 않으므로, 거기 있는 동안에는 본 것으로 세지 않는다 */
	let put: number | null = null;
	/** 그 슬라이드를 맨 위에 놓는다 */
	export function show(id: string) {
		slideOf(id)?.scrollIntoView({ block: 'start' });
		put = place();
	}
	onMount(() => { if (now) void tick().then(() => { if (now) show(now); }); });

	let timer: ReturnType<typeof setTimeout> | undefined;
	function scrolled() {
		clearTimeout(timer);
		if (!box || place() === put) return;
		put = null;
		timer = setTimeout(() => {
			const top = Math.max(box?.getBoundingClientRect().top ?? 0, 0) + 80;
			const rows = [...box?.querySelectorAll<HTMLElement>('[data-board-slide]') ?? []];
			const at = rows.find((row) => row.getBoundingClientRect().bottom > top)?.dataset.boardSlide;
			if (at && at !== now) seen(at);
		}, 120);
	}
	onMount(() => () => clearTimeout(timer));
</script>

<svelte:window onscrollcapture={scrolled} />
<div bind:this={box} class="board" data-films="all" data-list-scroll tabindex="-1" role="group" aria-label="버전이 있는 모든 슬라이드">
	{#each play.rows as { id, index, title, segment } (id)}
		{@const takes = segment.takes ?? []}
		{@const row = marks.plan?.rows.get(id)}
		<section class="slide" data-board-slide={id} aria-label={index + 1 + '번 ' + title}>
			<div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
				<h3 class="flex min-w-0 flex-1 basis-48 items-baseline gap-2 text-sm font-semibold"><span class="shrink-0 text-muted-foreground tabular-nums">{index + 1}</span><span class="truncate" {title}>{title}</span></h3>
				<div class="ml-auto flex items-center gap-1">
					<Button variant="ghost" class="[@media(hover:none)]:min-h-11" aria-pressed={live === id} onclick={() => watch(live === id ? null : id)}>
						{#if live === id}그림으로 보기{:else}<Play aria-hidden="true" />움직여 보기{/if}
					</Button>
					<Button variant="ghost" class="[@media(hover:none)]:min-h-11" disabled={!view.writable} onclick={() => marks.others(id)}>쓰는 것 빼고 모두 고르기</Button>
				</div>
			</div>
			{#if row}<TakeRemovalNote {view} {row} {marks} />{/if}
			<div class="cards">
				{#each takes as take (take.id)}
					{@const why = undrawable(view, segment, take)}
					{@const film = live === id ? play.films.find((film) => film.id === take.id && film.deck) : undefined}
					<div class="card" class:used={take.use && (row?.next ?? null) === null} class:next={row?.next === take.id} class:gone={marks.has(id, take.id)} data-card={take.id}>
						{#if why === null}
							<button type="button" class="screen" aria-label={index + 1 + '번 ' + take.name + ' 크게 보기'} onclick={() => look(id, take.id)}>
								<SlidePicture shot={shotOf(view, segment, take)} {canvas} />
								{#if film?.deck}
									{#key view.generation.id}
										<TakePlayer generation={view.generation} deck={film.deck} slide={id} at={play.placeOf(film)} title={take.name} onstop={(at) => play.arrive(film, at)} />
									{/key}
								{/if}
							</button>
						{:else}
							<div class="screen"><p class="none" style:aspect-ratio={canvas.w + ' / ' + canvas.h}><ImageOff size={18} aria-hidden="true" />{why}</p></div>
						{/if}
						<TakeLabel {view} {actions} {segment} {take} {why} {marks} marking menu={false} use={() => use(id, take.id)} removed={() => undefined} />
					</div>
				{/each}
			</div>
			{#if live === id}<div class="live"><TakeSteps {play} together="" /></div>{/if}
		</section>
	{/each}
</div>

<style>
	.board { min-height: 0; overflow: auto; padding: 0 1.25rem 1.25rem; }
	.board:focus { outline: none; }
	.slide { display: grid; gap: 0.625rem; padding-block: 1.25rem 1.5rem; }
	.slide + .slide { border-top: 1px solid var(--border); }
	.cards { display: grid; gap: 1.25rem 1rem; grid-template-columns: repeat(auto-fill, minmax(min(100%, 17rem), 1fr)); }
	.card { display: grid; align-content: start; gap: 0.5rem; min-width: 0; }
	.screen { position: relative; display: block; width: 100%; outline: 1px solid var(--stage-line); overflow: hidden; }
	button.screen { cursor: zoom-in; }
	.screen :global(.picture) { border: 0; }
	.none { display: grid; place-content: center; justify-items: center; gap: 0.375rem; padding: 1rem; text-align: center; color: var(--muted-foreground); }
	.used .screen, .next .screen { outline: 2px solid var(--selected); outline-offset: 2px; }
	.gone .screen { outline: 2px solid var(--destructive); outline-offset: 2px; }
	.gone .screen > :global(*) { opacity: 0.3; }
	.screen:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
	.live { border: 1px solid var(--border); }
	.live :global(.steps) { position: static; border-top: 0; }
	@media (max-width: 46rem) {
		.board { overflow: visible; padding-inline: 0.75rem; }
		.slide { scroll-margin-top: var(--spacing-bar); }
	}
</style>
