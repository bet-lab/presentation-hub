<script lang="ts">
	import { untrack } from 'svelte';
	import Clock from '@lucide/svelte/icons/clock';
	import ImageOff from '@lucide/svelte/icons/image-off';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import type { WatchPicture } from './editor.client.ts';
	import type { Pictures } from './segment-list.client.ts';

	let { index, beat, progress, title, selected, pictures, look, watchPicture, missing, select, retry, canvas }: {
		index: number; beat: number; progress: number; title: string; selected: boolean; pictures: Pictures;
		/** 이 자리의 그림을 정하는 값 */
		look: string;
		watchPicture: WatchPicture; missing: boolean; select(event: MouseEvent): void; retry(): void; canvas: { w: number; h: number };
	} = $props();
	let root: HTMLDivElement;
	/** 다 받은 그림. 구간을 고쳐도 새 그림을 다 받을 때까지 보인다. */
	let shown = $state.raw({ url: '', look: '' });
	let failure = $state('');
	let attempt = $state(0);
	const percent = $derived(Math.round(progress * 100) + '%');
	const label = $derived(title + ', ' + (beat ? '멈춤점 ' + beat : '도착') + ', 진행도 ' + percent);
	/** 받은 그림이 없거나 고치기 전의 것이다. 이때만 그림을 청하므로, 고치지 않은 구간의 그림은 저장해도 다시 받지 않는다. */
	const behind = $derived(!missing && shown.look !== look);
	const src = $derived(behind && pictures.state === 'ready' ? pictures.url(index) + (attempt ? '&retry=' + attempt : '') : '');
	const failed = $derived(behind && (pictures.state === 'failed' || (src !== '' && src === failure)));
	/** 덱이 막 바뀌었으면 새 주소를 받기 전이라 두 주소가 같을 수 있다. */
	const layers = $derived([...new Set([shown.url, failed ? '' : src])].filter(Boolean));

	/**
	 * 다 받거나 실패하거나 주소가 바뀌면 다음 그림에 자리를 내준다. 떼어 낸 그림의 늦은 응답은 듣지 않는다. 어느 look의 그림인지는 청한 때에
	 * 정해진다. 주소가 같으면 다시 매달지 않아, 장면이 바뀐 뒤에도 옛 그림이 새 look의 그림으로 적히지 않는다.
	 */
	function receive(url: string) {
		return (image: HTMLImageElement) => untrack(() => {
			const drawn = url === shown.url ? shown.look : look;
			const leave = watchPicture(image, url);
			image.onload = () => {
				leave();
				shown = { url, look: drawn };
			};
			image.onerror = () => {
				leave();
				failure = url;
				// 장면이 빠졌다가 돌아오면 앞의 그림을 다시 청할 수 있고, 그사이 덱을 고쳤으면 그 주소는 낡았다. 잊고 지금 주소로 청한다.
				if (url === shown.url) shown = { url: '', look: '' };
			};
			return () => {
				image.onload = image.onerror = null;
				leave();
			};
		});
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
		title={pictures.state === 'saving' && behind ? '저장 후 그림이 표시됩니다' : undefined}>
		<span class="picture" data-picture style:aspect-ratio={canvas.w + ' / ' + canvas.h}>
			{#if missing}
				<ImageOff size={14} aria-hidden="true" />
			{:else}
				{#each layers as url (url)}
					<img {@attach receive(url)} alt="" loading="eager" fetchpriority="low" decoding="sync" width={canvas.w} height={canvas.h}
						draggable="false" class:waiting={shown.url && url !== shown.url} data-kept={behind && url === shown.url ? '' : undefined} />
				{/each}
				{#if behind && (failed || shown.url || pictures.state === 'saving')}
					<span class="mark" class:over={shown.url}>
						{#if failed}<ImageOff size={14} aria-hidden="true" />{:else}<Clock size={14} aria-hidden="true" />{/if}
					</span>
				{/if}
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
	/* 글을 쓰다가 누르면 칸을 떠나며 저장이 시작되어 그림이 바뀐다. 누른 요소가 사라지면 브라우저가 클릭을 버리므로 늘 단추를 누르게 한다. */
	.picture { pointer-events: none; position: relative; display: grid; place-items: center; width: 100%; background: var(--canvas); border: 1px solid var(--stage-line); overflow: hidden; }
	.picture img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
	.picture img[data-kept] { opacity: 0.35; }
	.picture img.waiting { opacity: 0; }
	.mark { position: relative; }
	.mark.over { padding: 0.1875rem; border-radius: 9999px; background: var(--background); }
</style>
