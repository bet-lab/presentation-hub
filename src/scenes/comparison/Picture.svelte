<script lang="ts">
	import { tick } from 'svelte';
	import { mediaReady, mediaUrl, useHold, type SceneInput } from '@presentation-hub/scene-kit';

	let { src, alt, from, side, name, mode }: {
		src: string; alt: string; from: string; side: string; name: string; mode: SceneInput['mode']
	} = $props();
	const hold = useHold();

	const url = $derived(mediaUrl(src));
	// 그림 요소. 자리 표시로 바뀌어 그림이 내려가면 다시 null 이 된다
	let picture: HTMLImageElement | null = $state(null);
	// 읽지 못한 그림의 열쇠(방식과 주소). 지금 열쇠와 같은 동안에는 그림 자리에 자리 표시를 둔다
	let unread = $state('');
	const key = $derived(`${mode}\n${url}`);

	// 방식이나 주소가 바뀌면 앞의 실패를 잊고 새로 읽는다
	$effect(() => {
		if (unread !== '' && unread !== key) unread = '';
	});

	// 그림이 풀려 그릴 수 있을 때까지 준비를 미룬다. 읽지 못하면 캡처에서는 준비가 실패로 끝나고, 발표와 편집에서는 그림을
	// 자리 표시로 바꾼 뒤에 준비된다. 이 실행이 끝난 뒤에 온 실패는 읽지 못한 것으로 세지 않는다
	$effect(() => {
		if (picture === null) return;
		const from = key;
		let live = true;
		const decoding = picture.decode().then(
			() => undefined,
			(cause: unknown) => {
				if (live) throw cause;
			}
		);
		hold(
			mediaReady(decoding, mode).then(async (read) => {
				if (read || !live) return;
				unread = from;
				await tick();
			})
		);
		return () => {
			live = false;
		};
	});
</script>

{#if unread === key}
	<div data-media-unread role="img" aria-label={alt} data-object-from={from}></div>
{:else}
	<img bind:this={picture} src={url} {alt} data-object-from={from} data-object-쪽={side} data-object-이름={name || undefined} data-object-설명={alt || undefined} />
{/if}

<style>
	img,
	div {
		display: block;
		width: 100%;
		height: 100%;
		min-height: 0;
		object-fit: contain;
		/* 두 쪽 그림의 가로세로 비가 달라도 위 끝이 같은 높이에 놓인다 */
		object-position: left top;
	}
</style>
