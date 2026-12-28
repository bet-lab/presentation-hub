<script lang="ts">
	import { tick } from 'svelte';
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import ClockIcon from '@lucide/svelte/icons/clock';
	import type { WatchPicture } from './comparison.svelte.ts';

	let { id, src, name, ratio, index, current, priority, show, check, watchPicture }: {
		id: string; src: string; name: string; ratio: string; index: number; current: boolean; priority: number;
		show: () => void; check: () => void; watchPicture: WatchPicture;
	} = $props();
	let outcome = $state<'drawing' | 'drawn' | 'failed'>('drawing');
	let button = $state<HTMLButtonElement>();

	async function retry() {
		outcome = 'drawing';
		await tick();
		button?.focus({ preventScroll: true });
	}
</script>

{#if outcome === 'failed'}
	<div data-stop={index} class="grid place-content-center gap-1 bg-canvas text-center text-xs ring-1 ring-stage-line" style:aspect-ratio={ratio}>
		<CircleAlertIcon class="mx-auto size-4 text-destructive" aria-hidden="true" />
		<p>미리보기를 만들지 못했습니다.</p>
		<button type="button" class="underline" aria-label={name + ' 다시 시도'} onclick={retry}>다시 시도</button>
	</div>
{:else}
	<button type="button" bind:this={button} {id} class="relative min-w-0 bg-canvas ring-1 ring-stage-line" data-stop={index}
		aria-label={name + ' 크게 보기'} style:aspect-ratio={ratio} aria-current={current ? 'true' : undefined} onclick={show}>
		{#if outcome === 'drawing'}<ClockIcon class="absolute inset-0 m-auto size-4 text-muted-foreground" aria-hidden="true" />{/if}
		<!-- 주소가 붙기 전의 그림 칸에는 브라우저가 테두리를 그린다. 다 받을 때까지 감춘다. -->
		<img data-priority={priority} {@attach outcome === 'drawing' ? (image) => watchPicture(image, src) : undefined}
			class={['absolute inset-0 size-full', outcome === 'drawing' && 'opacity-0']} loading="eager" fetchpriority="low" alt=""
			onload={() => (outcome = 'drawn')} onerror={() => { outcome = 'failed'; check(); }} />
	</button>
{/if}

<style>
	button { cursor: pointer; }
	button:hover, button[aria-current] { outline: 2px solid var(--selected); outline-offset: 2px; }
	button:focus-visible { outline: 3px solid var(--ring); outline-offset: 2px; }
</style>
