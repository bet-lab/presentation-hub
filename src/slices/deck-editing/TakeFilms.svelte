<!-- 버전마다 플레이어를 하나씩 튼다. 나란히 놓거나, 한 자리에 겹쳐 놓고 하나만 보인다. 보는 방법을 바꿔도 틀던 플레이어가 그대로 이어진다. -->
<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import Check from '@lucide/svelte/icons/check';
	import ImageOff from '@lucide/svelte/icons/image-off';
	import X from '@lucide/svelte/icons/x';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Kbd } from '$hub-ui/ui/kbd/index.ts';
	import type { EditorPart } from './editor.client.ts';
	import SlidePicture from './SlidePicture.svelte';
	import type { TakePlayback } from './take-playback.svelte.ts';
	import { dayOf, shotOf } from './take-view.client.ts';
	import TakeMenu from './TakeMenu.svelte';
	import TakePlayer from './TakePlayer.svelte';

	let { view, actions, play, use, left, unsaved }: EditorPart & {
		play: TakePlayback;
		/** 그 버전을 쓴다 */
		use(take: string): void;
		/** 화면 가득 보기를 끝내고 머물 슬라이드 */
		left(segment: string | null): void;
		/** 저장하지 못한 것이 있다. 화면 가득 볼 때는 알림이 가려진다 */
		unsaved: boolean;
	} = $props();
	const canvas = $derived(view.deck.canvas);
	const segment = $derived(play.row?.segment);
	const wanted = $derived(play.wanted);
	const takes = $derived(play.films.filter(({ take }) => take));
	const chosen = $derived(wanted?.id === play.used);
	let box = $state<HTMLElement>();

	/** 화면 가득 볼 때의 이름과 단추. 손을 멈추면 사라진다 */
	let awake = $state(false);
	let timer: ReturnType<typeof setTimeout> | undefined;
	export function wake() {
		awake = play.full && takes.length > 0;
		clearTimeout(timer);
		timer = setTimeout(() => { awake = false; }, 2600);
	}
	export function hush() { awake = false; }
	onDestroy(() => clearTimeout(timer));

	/** 단추에 남은 초점을 거둔다 */
	export function rest() { box?.focus({ preventScroll: true }); }

	/** 크게 보고 있는 버전을 쓴다. 다음 슬라이드가 들어오는 동안이면 이미 보이는 그 슬라이드의 것이다 */
	export function useSeen() {
		play.land();
		if (play.wanted?.take) use(play.wanted.id);
		wake();
	}

	/** 누른 단추가 없어지면 쓰는 버전의 메뉴에서 이어 간다 */
	function settle() {
		if (document.activeElement !== document.body) return;
		(box?.querySelector<HTMLElement>('.used [data-take-menu]') ?? box)?.focus({ preventScroll: true });
	}
	/** 「이걸로 쓰기」를 누른 버전. 쓰게 되면 그 단추가 없어진다 */
	let pressed: string | null = null;
	$effect(() => {
		if (play.used !== pressed) return;
		pressed = null;
		settle();
	});

	export async function open() {
		play.enter();
		await tick();
		rest();
		wake();
		// 아이폰처럼 화면 전체를 내주지 않는 브라우저에서는 창을 가득 채운다.
		await box?.requestFullscreen?.().catch(() => undefined);
		// 전체 화면으로 바뀌는 사이에 끝냈으면 그 화면도 닫는다.
		if (!play.full && document.fullscreenElement) await document.exitFullscreen();
	}

	export function close() {
		if (!play.full) return;
		left(play.leave());
		awake = false;
		if (document.fullscreenElement) void document.exitFullscreen();
		rest();
	}

	// 발표 화면처럼 오른쪽 반을 누르거나 왼쪽으로 쓸면 다음으로 간다.
	let from: PointerEvent | null = null;
	function down(event: PointerEvent) {
		if (!play.full) return;
		wake();
		const button = event.target instanceof Element && event.target.closest('button');
		from = event.pointerType !== 'mouse' && event.isPrimary && !button ? event : null;
	}
	function up(event: PointerEvent) {
		const start = from;
		from = null;
		if (!start || start.pointerId !== event.pointerId) return;
		const [x, y] = [event.clientX - start.clientX, event.clientY - start.clientY];
		if (Math.hypot(x, y) <= 12) play.move(event.clientX >= window.innerWidth / 2 ? 1 : -1);
		else if (Math.abs(x) >= 40 && Math.abs(x) > Math.abs(y) * 1.5) play.move(x < 0 ? 1 : -1);
	}
</script>

<svelte:document onfullscreenchange={() => { if (!document.fullscreenElement) close(); }} />

{#if play.big && !play.full}
	<div class="flex flex-wrap items-center gap-1.5 border-b bg-background px-3 py-2" role="group" aria-label="보이는 버전">
		{#each takes as { id, take, why } (id)}
			<button type="button" class="tab flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1 font-medium" aria-pressed={id === wanted?.id}
				disabled={why !== null} title={why ?? take?.why} data-look={id} onclick={(event) => { play.look(id); if (event.detail) rest(); }}>
				{take?.name}{#if id === play.used}<Check size={13} class="text-selected" aria-label="쓰는 중" />{/if}
			</button>
		{/each}
		<span class="keys ml-1 flex items-center gap-1 text-2xs text-muted-foreground"><Kbd>V</Kbd> 다음 버전 <Kbd>Enter</Kbd> 이걸로 쓰기</span>
	</div>
{/if}
<div bind:this={box} class="films" class:big={play.big} class:full={play.full} class:dark={play.full} tabindex="-1" data-films={play.full ? 'full' : play.big ? 'big' : 'side'}
	style:--shape={canvas.w / canvas.h} style:--least={takes.length > 4 ? '17rem' : '22rem'}
	onpointermove={(event) => { if (play.full && event.pointerType === 'mouse') wake(); }} onpointerdown={down} onpointerup={up} onpointercancel={() => { from = null; }} role="group" aria-label={play.row?.title}>
	{#each play.films as film (film.key)}
		{@const { take, id } = film}
		<div class="film" class:used={take && id === play.used} class:away={play.big && film.reel !== play.showing} data-film={id}>
			<div class="screen">
				{#if film.deck}
					{#if segment && !play.full}
						<!-- 플레이어를 이어 쓰는 다른 슬라이드나 버전에 앞의 그림을 남기지 않는다. -->
						{#key segment.id + ' ' + id}<SlidePicture shot={shotOf(view, segment, take)} {canvas} />{/key}
					{/if}
					{#key view.generation.id}
						<TakePlayer generation={view.generation} deck={film.deck} slide={segment?.id} at={play.placeOf(film)} title={take?.name ?? play.row?.title ?? ''} onstop={(at) => play.arrive(film, at)} />
					{/key}
				{:else}
					<p class="grid justify-items-center gap-1.5 p-4 text-center text-muted-foreground"><ImageOff size={18} aria-hidden="true" />{film.why}</p>
				{/if}
			</div>
			{#if take && segment}
				<div class="label flex min-w-0 items-start gap-2">
					<div class="grid min-w-0 flex-1">
						<span class="truncate text-sm font-semibold" title={take.name}>{take.name}</span>
						<span class="memo text-muted-foreground" title={take.why}>{[dayOf(take.made), take.why].filter(Boolean).join(' · ')}</span>
					</div>
					{#if id === play.used}
						<span class="flex h-control shrink-0 items-center gap-1 px-2 font-semibold text-selected"><Check size={14} aria-hidden="true" />쓰는 중</span>
					{:else}
						<Button variant="outline" class="[@media(hover:none)]:min-h-11" disabled={!view.writable || film.why !== null} title={film.why} data-use={id}
							aria-label={take.name + ' · 이걸로 쓰기'} onclick={() => { pressed = id; use(id); }}>이걸로 쓰기</Button>
					{/if}
					<TakeMenu {view} {actions} {segment} {take} class="mt-0.5" removed={() => void tick().then(settle)} />
				</div>
			{/if}
		</div>
	{/each}
	{#if play.full}
		<div class="bar flex items-center gap-1 rounded-md border bg-popover px-2 py-1 text-popover-foreground shadow-lg" class:awake>
			<p role="status" class="flex min-w-0 items-center gap-1.5 px-1 text-sm">
				<span class="truncate font-semibold">{wanted?.take?.name}</span>
				<span class="shrink-0 text-2xs text-muted-foreground tabular-nums">{takes.findIndex(({ id }) => id === wanted?.id) + 1}/{takes.length}</span>
				{#if chosen}<span class="flex shrink-0 items-center gap-1 text-2xs text-selected"><Check size={12} aria-hidden="true" />쓰는 중</span>{/if}
				{#if unsaved}<span class="shrink-0 text-2xs text-warning">저장 못 함</span>{/if}
			</p>
			<Button variant="ghost" class="[@media(hover:none)]:min-h-11" onclick={(event: MouseEvent) => { play.flip(1); wake(); if (event.detail) rest(); }}>다음 버전 <Kbd class="keys">V</Kbd></Button>
			{#if !chosen && wanted}
				<Button class="[@media(hover:none)]:min-h-11" disabled={!view.writable} onclick={() => { useSeen(); rest(); }}>이걸로 쓰기 <Kbd class="keys">Enter</Kbd></Button>
			{/if}
			<Button variant="ghost" size="icon" class="[@media(hover:none)]:size-11" aria-label="화면 가득 보기 끝내기" title="화면 가득 보기 끝내기 (Esc)" onclick={close}><X aria-hidden="true" /></Button>
		</div>
	{/if}
</div>

<style>
	.films { flex: 1 1 0; display: grid; align-content: safe center; gap: 1.25rem 1rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, var(--least)), 1fr)); min-height: 0; overflow: auto; padding: 1.25rem; }
	.films:focus { outline: none; }
	.film { display: grid; align-content: start; gap: 0.5rem; min-width: 0; }
	.screen { position: relative; display: grid; place-items: center; width: 100%; aspect-ratio: var(--shape); overflow: hidden; background: var(--canvas); outline: 1px solid var(--stage-line); }
	.used .screen { outline: 2px solid var(--selected); outline-offset: 2px; }
	.screen :global(.picture) { height: 100%; border: 0; }
	.memo { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
	.big { grid-template-columns: minmax(0, 1fr); }
	.big .film { grid-area: 1 / 1; width: 100%; max-width: calc((100dvh - 21rem) * var(--shape)); margin-inline: auto; }
	.big .away { visibility: hidden; }
	.big .screen, .big .used .screen { outline: 1px solid var(--stage-line); outline-offset: 0; }
	.full { position: fixed; inset: 0; z-index: 60; align-content: center; gap: 0; overflow: hidden; padding: 0; background: var(--background); touch-action: none; }
	.full .film { max-width: calc(100dvh * var(--shape)); }
	.full .screen, .full .used .screen { outline: none; }
	.full .label { display: none; }
	.bar { position: absolute; bottom: 1rem; left: 50%; max-width: calc(100vw - 1rem); translate: -50% 0; visibility: hidden; }
	.bar.awake, .bar:focus-within { visibility: visible; }
	.tab[aria-pressed='true'] { background: var(--selected); border-color: var(--selected); color: var(--selected-foreground); }
	.tab[aria-pressed='true'] :global(svg) { color: inherit; }
	.tab:disabled { color: var(--muted-foreground); }
	.tab:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
	@media (hover: none) {
		.tab { min-height: 2.75rem; min-width: 2.75rem; }
		.keys, .bar :global(.keys) { display: none; }
	}
	@media (max-width: 46rem) {
		.films:not(.full) { grid-template-columns: minmax(0, 1fr); align-content: start; padding: 0.75rem; }
		.big .film { max-width: none; }
	}
</style>
