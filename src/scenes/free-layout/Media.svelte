<script lang="ts">
	import { tick } from 'svelte';
	import { followClip, mediaReady, mediaUrl, useHold, type Clip, type SceneInput } from '@presentation-hub/scene-kit';
	import type { Props } from './scene.ts';

	type MediaBox = Extract<Props['boxes'][number], { kind: 'image' | 'video' }>;
	let { box, visible, time, phase, mode }: Pick<SceneInput, 'time' | 'phase' | 'mode'> & {
		box: MediaBox;
		visible: boolean;
	} = $props();

	const hold = useHold();
	const src = $derived(mediaUrl(box.src));
	let image: HTMLImageElement | null = $state(null);
	let video: HTMLVideoElement | null = $state(null);
	let clip: Clip | undefined = $state.raw();
	let unread = $state(false);

	/** 방식·종류·주소가 바뀌면 새 상자가 읽는다. 앞 상자의 늦은 실패는 버린다. */
	function holdMedia(loading: Promise<void>): () => void {
		let live = true;
		const current = loading.catch((cause: unknown) => {
			if (live) throw cause;
		});
		hold(
			mediaReady(current, mode).then(async (read) => {
				if (read || !live) return;
				unread = true;
				await tick();
			})
		);
		return () => { live = false; };
	}

	$effect(() => {
		if (image) return holdMedia(image.decode());
	});

	$effect(() => {
		if (!video) return;
		const current = followClip(video, src);
		clip = current;
		const cancel = holdMedia(current.read);
		return () => {
			cancel();
			current.stop();
			clip = undefined;
		};
	});

	// 감춘 동안에는 첫 프레임에서 멈춘다. 다시 나타나면 해당 구간의 장면 시각으로 간다.
	$effect(() => {
		if (clip) return holdMedia(clip.follow(visible ? time : 0, visible && phase !== 'idle' && mode !== 'capture'));
	});
</script>

{#if unread}
	<div data-media-unread role="img" aria-label={box.alt}></div>
{:else if box.kind === 'image'}
	<img bind:this={image} {src} alt={box.alt} />
{:else}
	<video bind:this={video} aria-label={box.alt} muted loop playsinline preload="auto"></video>
{/if}

<style>
	img,
	video,
	[data-media-unread] {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: contain;
		background: var(--color-surface);
	}

	[data-media-unread] {
		box-sizing: border-box;
		border: 1px solid var(--color-border);
	}
</style>
