<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { followClip, mediaReady, mediaUrl, pictureBorder, pictureFold, pictureSized, pictureView, useHold, type Clip, type SceneInput } from '@presentation-hub/scene-kit';
	import type { Props } from './scene.ts';

	type MediaBox = Extract<Props['boxes'][number], { kind: 'image' | 'video' }>;
	let { box, number, visible, progress, time, phase, mode }: Pick<SceneInput, 'progress' | 'time' | 'phase' | 'mode'> & {
		box: MediaBox;
		number: number;
		visible: boolean;
	} = $props();

	const hold = useHold();
	const src = $derived(mediaUrl(box.src));
	let image: HTMLImageElement | null = $state(null);
	let decoded = $state(false);
	// 해독한 그림의 가로세로 비. 0 은 아직 모른다
	let ratio = $state(0);
	const filled = $derived(box.kind === 'image' && box.fit === 'fill');
	const view = $derived(box.kind === 'image' && filled ? pictureView(box, ratio, `${box.width}px`, `${box.height}px`) : undefined);
	// 비율을 알기 전에도 자르는 그림인지 안다
	const cropped = $derived(box.kind === 'image' && filled && pictureView(box, 1) !== undefined);
	// 폭이나 높이를 적지 않은 SVG 는 거짓이다
	let sized = $state(true);
	let video: HTMLVideoElement | null = $state(null);
	let still: HTMLCanvasElement | null = $state(null);
	let clip: Clip | undefined = $state.raw();
	let drawing = $state.raw<Promise<void>>();
	let shown = $state(false);
	let unread = $state(false);

	/** 읽기와 그리기가 끝날 약속을 만든다. 교체된 입력의 늦은 그리기와 실패는 버린다. */
	function prepareMedia(loading: Promise<void>, draw?: () => void) {
		let live = true;
		const current = loading.then(() => {
			if (live) draw?.();
		}, (cause: unknown) => {
			if (live) throw cause;
		});
		const ready = mediaReady(current, mode).then(async (read) => {
			if (read || !live) return;
			unread = true;
			await tick();
		});
		return { ready, cancel: () => { live = false; } };
	}

	$effect(() => {
		if (!image) return;
		const shown = image;
		const cut = cropped;
		let known = true;
		const task = prepareMedia(shown.decode().then(async () => { if (cut) known = await pictureSized(shown); }), () => {
			sized = known;
			ratio = shown.naturalHeight > 0 ? shown.naturalWidth / shown.naturalHeight : 0;
			decoded = true;
		});
		hold(task.ready);
		return task.cancel;
	});

	$effect(() => {
		if (!video) return;
		const current = followClip(video, src);
		clip = current;
		const task = prepareMedia(current.read);
		hold(task.ready);
		return () => {
			task.cancel();
			current.stop();
			clip = undefined;
		};
	});

	// 감춘 동안에는 첫 프레임에서 멈춘다. 다시 나타나면 해당 구간의 장면 시각으로 간다.
	$effect(() => {
		if (!clip || !video) return;
		const element = video;
		const frame = still;
		if (!visible) shown = false;
		// 첫 프레임을 보인 일 자체가 새 입력으로 잡혀 탐색과 준비를 다시 걸지 않게 한다.
		const reveal = visible && mode !== 'capture' && !untrack(() => shown) ? () => { shown = true; } : undefined;
		const followed = clip.follow(visible ? time : 0, visible && phase !== 'idle' && mode !== 'capture', reveal);
		// Chrome은 영상의 화면 합성과 인쇄에 서로 다른 색 변환을 쓴다. 캡처 화면과 PDF에는
		// 탐색이 끝난 같은 프레임을 원래 해상도로 그린다. 발표의 동영상 재생은 그대로 둔다.
		const task = prepareMedia(followed, () => {
			if (!frame) return;
			frame.width = element.videoWidth;
			frame.height = element.videoHeight;
			// WebKit은 GPU 캔버스에 같은 프레임을 그려도 채널 값이 1씩 다를 때가 있다. 색 변환을 CPU에 맡겨 늘 같은 값을 얻는다.
			const context = frame.getContext('2d', { willReadFrequently: true });
			if (!context || !frame.width || !frame.height || element.error || element.seeking ||
				element.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
				throw new Error('영상의 정지 화면을 그릴 수 없다');
			}
			context.drawImage(element, 0, 0);
		});
		drawing = task.ready;
		return () => {
			task.cancel();
			drawing = undefined;
		};
	});

	// 무대는 진행도만 달라져도 새 입력의 준비를 따로 센다. 같은 프레임을 다시 탐색하거나
	// 그리지 않고, 아래 입력 중 하나가 바뀔 때마다 지금 그리는 약속을 그 입력에도 건다.
	$effect(() => {
		if (!drawing) return;
		void progress;
		void time;
		void phase;
		hold(drawing);
	});
</script>

{#if unread}
	<div data-media-unread role="img" aria-label={box.alt}></div>
{:else if box.kind === 'image'}
	<img
		bind:this={image}
		{src}
		alt={box.alt}
		class:filled
		class:redrawn={view !== undefined && !sized}
		style:object-view-box={sized ? view : undefined}
		style:padding-left={view && !sized ? pictureFold : undefined}
		style:border-image={view && !sized ? pictureBorder(view, src) : undefined}
		data-decoding={mode === 'capture' && !decoded ? '' : undefined}
		data-object-상자={number}
		data-object-설명={box.alt || undefined}
	/>
{:else}
	<video
		bind:this={video}
		class:concealed={!shown}
		aria-label={box.alt}
		muted
		loop
		playsinline
		preload="auto"
		data-object-상자={number}
		data-object-설명={box.alt || undefined}
	></video>
	{#if visible && mode === 'capture'}
		<canvas bind:this={still} aria-hidden="true"></canvas>
	{/if}
{/if}

<style>
	img,
	video,
	canvas,
	[data-media-unread] {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
	}

	.filled {
		object-fit: cover;
	}

	/* 보일 부분을 테두리 그림이 그리므로 그림 요소의 내용은 접는다 */
	.redrawn {
		box-sizing: border-box;
	}

	/* 첫 탐색 중에는 배경을 그대로 보인다. 캡처에서는 캔버스만 인쇄한다. */
	.concealed {
		opacity: 0;
	}

	canvas {
		position: absolute;
		inset: 0;
	}

	/* 읽지 못한 매체의 자리만 칠한다. 읽은 그림과 영상에 바탕을 주면 배경을 오려 낸 그림이 뒤에 놓인 글을 가린다. */
	[data-media-unread] {
		box-sizing: border-box;
		border: 1px solid var(--color-border);
		background: var(--color-surface);
	}
</style>
