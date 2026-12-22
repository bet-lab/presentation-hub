<script lang="ts">
	import { tick } from 'svelte';
	let { id, src, name, ratio, index, current, show, check }: {
		id: string; src: string; name: string; ratio: string; index: number; current: boolean;
		show: () => void; check: () => void;
	} = $props();
	let failed = $state(false);
	let button = $state<HTMLButtonElement>();

	async function retry() {
		failed = false;
		await tick();
		button?.focus({ preventScroll: true });
	}
</script>

{#if failed}
	<div data-stop={index} class="grid place-content-center gap-1 bg-canvas text-center text-xs ring-1 ring-stage-line" style:aspect-ratio={ratio}>
		<p>그리지 못했습니다.</p>
		<button type="button" class="underline" aria-label={name + ' 다시 시도'} onclick={retry}>다시 시도</button>
	</div>
{:else}
	<button type="button" bind:this={button} {id} class="relative min-w-0 bg-canvas ring-1 ring-stage-line" data-stop={index}
		aria-label={name + ' 크게 보기'} style:aspect-ratio={ratio} aria-current={current ? 'true' : undefined} onclick={show}>
		<img class="absolute inset-0 size-full" loading="lazy" {src} alt="" onerror={() => { failed = true; check(); }} />
	</button>
{/if}

<style>
	button { cursor: pointer; }
	button:hover, button[aria-current] { outline: 2px solid var(--selected); outline-offset: 2px; }
	button:focus-visible { outline: 3px solid var(--ring); outline-offset: 2px; }
</style>
