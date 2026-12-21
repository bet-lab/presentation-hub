<!-- 선택한 영상 하나만 연다. 동작 줄이기 변경 시 재생 중인 영상도 멈춘다. -->
<script lang="ts">
	import { onMount } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import LibraryPicture from './LibraryPicture.svelte';

	let { src, poster, title }: { src: string; poster?: string; title: string } = $props();
	let video: HTMLVideoElement | undefined = $state();
	let playing = $state(false);
	let failed = $state(false);

	/** 브라우저가 재생을 보류하면 재생 단추를 남긴다. */
	function play() {
		void video?.play().catch(() => { playing = false; });
	}

	onMount(() => {
		const motion = matchMedia('(prefers-reduced-motion: reduce)');
		const current = video;
		const sync = () => {
			if (motion.matches) current?.pause();
			else play();
		};
		sync();
		motion.addEventListener('change', sync);
		return () => {
			motion.removeEventListener('change', sync);
			current?.pause();
		};
	});
</script>

{#if failed}
	<LibraryPicture src={poster} alt={title} contain />
	<p role="status">영상을 불러오지 못했습니다.</p>
{:else}
	<video bind:this={video} {src} {poster} class="aspect-video w-full bg-canvas object-contain"
		muted playsinline loop controls aria-label={title} onerror={() => failed = true}
		onplay={() => playing = true} onpause={() => playing = false}>
		<track kind="captions" label="한국어" srclang="ko" src="data:text/vtt,WEBVTT" />
	</video>
	<Button variant="outline" onclick={() => playing ? video?.pause() : play()}>{playing ? '일시 정지' : '재생'}</Button>
{/if}
