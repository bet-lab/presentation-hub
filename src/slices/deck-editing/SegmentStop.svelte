<script lang="ts">
	import { onMount } from 'svelte';
	import Clock from '@lucide/svelte/icons/clock';
	import ImageOff from '@lucide/svelte/icons/image-off';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import type { Pictures } from './segment-list.client.ts';

	let { index, beat, progress, title, selected, pictures, missing, select, retry, canvas }: {
		index: number; beat: number; progress: number; title: string; selected: boolean; pictures: Pictures;
		missing: boolean; select(): void; retry(): void; canvas: { w: number; h: number };
	} = $props();
	let root: HTMLDivElement;
	let visible = $state(false);
	let failure = $state('');
	let attempt = $state(0);
	const percent = $derived(Math.round(progress * 100) + '%');
	const label = $derived(title + ', ' + (beat ? '멈춤점 ' + beat : '도착') + ', 진행도 ' + percent);
	const src = $derived(pictures.state === 'ready' && !missing ? pictures.url(index) + (attempt ? '&retry=' + attempt : '') : '');
	const failed = $derived(!missing && (pictures.state === 'failed' || (src !== '' && src === failure)));

	onMount(() => {
		if (!('IntersectionObserver' in window)) {
			visible = true;
			return;
		}
		const observer = new IntersectionObserver(([entry]) => {
			if (entry?.isIntersecting) {
				visible = true;
				observer.disconnect();
			}
		}, { rootMargin: '96px' });
		observer.observe(root);
		return () => observer.disconnect();
	});

	function reconnect() {
		if (failed && src) {
			failure = '';
			attempt++;
		}
	}

	// 네트워크를 기다리는 자리만 재연결을 구독한다.
	$effect(() => {
		if (!failed || !src) return;
		window.addEventListener('online', reconnect);
		return () => window.removeEventListener('online', reconnect);
	});

	function retryImage() {
		if (pictures.state === 'failed') retry();
		else reconnect();
		root.querySelector('button')?.focus();
	}
</script>


<div class="min-w-0" bind:this={root}>
	<button type="button" class="stop" data-stop={index} aria-label={label} aria-pressed={selected} onclick={select}>
		<span class="picture" data-picture style:aspect-ratio={canvas.w + ' / ' + canvas.h}>
			{#if missing || failed}
				<ImageOff size={14} aria-hidden="true" />
			{:else if pictures.state === 'saving'}
				<span title="저장 후 그림이 표시됩니다"><Clock size={14} aria-hidden="true" /></span>
			{:else if visible && src}
				{#key src}
					{@const url = src}
					<img src={url} alt="" loading="lazy" decoding="async" width={canvas.w} height={canvas.h} draggable="false"
						onerror={() => { if (url === src) failure = url; }} />
				{/key}
			{/if}
		</span>
		<span class="-mx-0.5 text-2xs whitespace-nowrap tabular-nums">{beat ? percent : '도착'}</span>
	</button>
	{#if failed}
		<button type="button" class="flex min-h-6 w-full items-center justify-center gap-1 rounded-sm text-2xs hover:bg-accent"
			aria-label={label + ' 그림 다시 시도'} title="그림 다시 시도" onclick={retryImage}>
			<RotateCw size={12} aria-hidden="true" />다시
		</button>
	{/if}
</div>

<style>
	.stop { width: 100%; display: grid; gap: 0.125rem; padding: 0.1875rem; border: 1px solid transparent; border-radius: var(--radius); align-content: start; }
	.stop:hover { background: var(--accent); }
	.stop[aria-pressed='true'] { border-color: var(--selected); }
	button:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
	.picture { position: relative; display: grid; place-items: center; width: 100%; background: var(--canvas); border: 1px solid var(--stage-line); overflow: hidden; }
	.picture img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
</style>
