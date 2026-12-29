<script lang="ts">
	import { tick } from 'svelte';
	import { mediaReady, mediaUrl, useHold, type SceneInput } from '@presentation-hub/scene-kit';

	let { src, caption, mark, from, mode, ratio = $bindable() }: {
		src: string; caption: string; mark: string; from: string; mode: SceneInput['mode']; ratio: number
	} = $props();
	const hold = useHold();

	const url = $derived(src === '' ? '' : mediaUrl(src));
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
		const shown = picture;
		let live = true;
		const decoding = shown.decode().then(
			() => undefined,
			(cause: unknown) => {
				if (live) throw cause;
			}
		);
		hold(
			mediaReady(decoding, mode).then(async (read) => {
				if (!live) return;
				if (!read) unread = from;
				else if (shown.naturalHeight > 0) ratio = shown.naturalWidth / shown.naturalHeight;
				await tick();
			})
		);
		return () => {
			live = false;
		};
	});
</script>

<!-- 그림은 비율을 지키며 칸에 드는 만큼 커지고, 설명에 붙도록 칸의 아래 가운데에 놓인다. 설명은 figcaption 이 읽으므로 alt 는 비운다 -->
<div class="frame" style:--scene-ratio={ratio}>
	{#if url === ''}
		<!-- 고르지 않은 그림의 칸은 비워 둔다 -->
	{:else if unread === key}
		<div class="unread" data-media-unread data-object-from={from}></div>
	{:else}
		<img bind:this={picture} src={url} alt="" data-object-from={from} data-object-표시={mark || undefined} data-object-설명={caption || undefined} />
	{/if}
</div>

<style>
	.frame {
		container-type: size;
		display: grid;
		align-items: end;
		justify-items: center;
		min-height: 0;
	}

	/* 테두리 1px 을 더한 크기가 칸에 든다. 0.1px 은 높이의 반올림 몫이다 */
	img,
	.unread {
		box-sizing: border-box;
		width: min(100cqw, (100cqh - 2px) * var(--scene-ratio) + 2.1px);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
	}

	img {
		display: block;
		height: auto;
	}

	.unread {
		aspect-ratio: var(--scene-ratio);
		background: var(--color-surface);
	}
</style>
