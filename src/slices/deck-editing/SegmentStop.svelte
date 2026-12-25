<script lang="ts">
	import Clock from '@lucide/svelte/icons/clock';
	import ImageOff from '@lucide/svelte/icons/image-off';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import type { WatchPicture } from './editor.client.ts';
	import type { Pictures } from './segment-list.client.ts';

	let { index, beat, progress, title, selected, pictures, watchPicture, missing, select, retry, canvas }: {
		index: number; beat: number; progress: number; title: string; selected: boolean; pictures: Pictures;
		watchPicture: WatchPicture; missing: boolean; select(event: MouseEvent): void; retry(): void; canvas: { w: number; h: number };
	} = $props();
	let root: HTMLDivElement;
	let failure = $state('');
	let attempt = $state(0);
	const percent = $derived(Math.round(progress * 100) + '%');
	const label = $derived(title + ', ' + (beat ? '멈춤점 ' + beat : '도착') + ', 진행도 ' + percent);
	const src = $derived(pictures.state === 'ready' && !missing ? pictures.url(index) + (attempt ? '&retry=' + attempt : '') : '');
	const failed = $derived(!missing && (pictures.state === 'failed' || (src !== '' && src === failure)));

	/** 다 받거나 실패하거나 주소가 바뀌면 다음 그림에 자리를 내준다. 떼어 낸 그림의 늦은 응답은 듣지 않는다. */
	function receive(url: string) {
		return (image: HTMLImageElement) => {
			const leave = watchPicture(image, url);
			image.onload = leave;
			image.onerror = () => { failure = url; };
			return () => {
				image.onload = image.onerror = null;
				leave();
			};
		};
	}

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
	<button type="button" class="stop" data-stop={index} aria-label={label} aria-pressed={selected} onclick={select}
		title={pictures.state === 'saving' && !missing ? '저장 후 그림이 표시됩니다' : undefined}>
		<span class="picture" data-picture style:aspect-ratio={canvas.w + ' / ' + canvas.h}>
			{#if missing || failed}
				<ImageOff size={14} aria-hidden="true" />
			{:else if pictures.state === 'saving'}
				<Clock size={14} aria-hidden="true" />
			{:else if src}
				{#key src}
					<img {@attach receive(src)} alt="" loading="eager" fetchpriority="low" decoding="async"
						width={canvas.w} height={canvas.h} draggable="false" />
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
	/* 글을 쓰다가 누르면 칸을 떠나며 저장이 시작되어 그림이 시계로 바뀐다. 누른 요소가 사라지면 브라우저가 클릭을 버리므로 늘 단추를 누르게 한다. */
	.picture { pointer-events: none; position: relative; display: grid; place-items: center; width: 100%; background: var(--canvas); border: 1px solid var(--stage-line); overflow: hidden; }
	.picture img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
</style>
