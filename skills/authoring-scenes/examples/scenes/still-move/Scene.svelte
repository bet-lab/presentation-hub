<script lang="ts">
	import { tick } from 'svelte';
	import { followClip, mediaReady, mediaUrl, useHold, type Clip, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas, progress, phase, mode }: SceneInput = $props();
	const hold = useHold();

	const url = (value: unknown): string => (typeof value === 'string' ? mediaUrl(value) : '');
	const title = $derived(typeof props.title === 'string' ? props.title : '');
	const first = $derived(url(props.first));
	const last = $derived(url(props.last));
	const move = $derived(url(props.clip));

	let before: HTMLImageElement | null = $state(null);
	let after: HTMLImageElement | null = $state(null);
	let video: HTMLVideoElement | null = $state(null);
	let clip: Clip | undefined = $state.raw();
	// True once the clip has a frame to show.
	let playable = $state(false);

	// A still covers the clip at each stop and fades over one tenth of the move.
	// Without a playable clip the first still stays until the last one covers it.
	const clamp = (value: number): number => Math.min(1, Math.max(0, value));
	const firstShown = $derived(playable ? clamp(1 - progress * 10) : 1);
	const lastShown = $derived(clamp(progress * 10 - 9));
	// Hide the clip while a still covers it. Otherwise its frame tints the edge pixels of the still.
	const covered = $derived(firstShown === 1 || lastShown === 1);

	const wait = (work: Promise<void>): void => {
		hold(mediaReady(work, mode).then(() => tick()));
	};

	$effect(() => {
		if (before !== null && first !== '') wait(before.decode());
		if (after !== null && last !== '') wait(after.decode());
	});

	$effect(() => {
		if (video === null || move === '') return;
		const current = followClip(video, move);
		clip = current;
		playable = false;
		return () => {
			current.stop();
			clip = undefined;
		};
	});

	$effect(() => {
		if (clip === undefined || video === null) return;
		const [current, element, at] = [clip, video, progress];
		const moving = phase !== 'idle' && mode !== 'capture';
		// The length is known once the first frame is read. Register the whole chain here, because a later callback cannot call hold.
		wait(
			current.read.then(() => {
				// followClip repeats the clip. Stop just short of the end, and stay there if the clip gets there before the move does.
				const end = element.duration - 0.02;
				const time = Math.min(at * element.duration, end);
				const early = element.currentTime >= end && time > end / 2;
				return current.follow(time, moving && !early, playable ? undefined : () => (playable = true));
			})
		);
	});
</script>

<section style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h2>{title}</h2>
	<div class="frame">
		<video bind:this={video} muted playsinline preload="auto" style:opacity={covered ? 0 : 1}></video>
		<img bind:this={before} src={first} alt="" style:opacity={firstShown} />
		<img bind:this={after} src={last} alt="" style:opacity={lastShown} />
	</div>
</section>

<style>
	section {
		box-sizing: border-box;
		display: grid;
		grid-template-rows: auto minmax(0, 1fr);
		row-gap: var(--layout-title-gap);
		padding: var(--layout-title-top) var(--layout-margin-right) var(--layout-margin-bottom) var(--layout-margin-left);
	}

	h2 {
		justify-self: var(--layout-title-align);
		max-width: var(--layout-title-max-width);
		margin: 0;
		font-family: var(--font-heading);
		font-size: var(--font-title-large);
		line-height: var(--leading-title-content);
	}

	.frame {
		position: relative;
		overflow: hidden;
	}

	/* All three layers share one box and one crop, so the picture stays put when a still gives way to the clip. */
	video,
	img {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
</style>
