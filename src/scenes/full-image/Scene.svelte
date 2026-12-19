<script lang="ts">
	import { tick } from 'svelte';
	import { mediaReady, mediaUrl, useHold, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, mode, canvas }: SceneInput = $props();
	const hold = useHold();

	const image = $derived(typeof props.image === 'string' ? mediaUrl(props.image) : '');
	const caption = $derived(typeof props.caption === 'string' ? props.caption : '');

	// 그림 요소. 자리 표시로 바뀌어 그림이 내려가면 다시 null 이 된다
	let picture: HTMLImageElement | null = $state(null);
	// 읽지 못한 그림의 주소. 이 주소를 그리는 동안에는 그림 자리에 자리 표시를 둔다
	let unread = $state('');

	// 그림이 풀려 그릴 수 있을 때까지 준비를 미룬다. 읽지 못하면 캡처에서는 준비가 실패로 끝나고, 발표와 편집에서는 그림을
	// 자리 표시로 바꾼 뒤에 준비된다. 그림이 내려간 뒤의 재실행은 준비를 미루지 않는다
	$effect(() => {
		if (picture === null || image === '') return;
		const from = image;
		hold(
			mediaReady(picture.decode(), mode).then(async (read) => {
				if (read) return;
				unread = from;
				await tick();
			})
		);
	});
</script>

<!--
	논리 캔버스 px 로 그린다. 그림은 캔버스의 위와 양옆 끝까지 채우고(비율이 다르면 가운데를 남기고 잘라 낸다), 설명 한 줄은 그 아래
	바깥 여백 안에 둔다. 설명의 가로 정렬은 제목 자리의 값을 따른다. 진행도와 무관한 낱장이라 data-progress-part 를 달지 않는다.
	그림의 설명은 figcaption 이 읽는다. 같은 글을 대체 글로 또 두면 두 번 읽히므로 alt 는 비운다
-->
<figure class="full-image" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<div class="frame">
		{#if image !== ''}
			{#if unread === image}
				<div class="unread" data-media-unread></div>
			{:else}
				<img bind:this={picture} src={image} alt="" />
			{/if}
		{/if}
	</div>
	<figcaption>{caption}</figcaption>
</figure>

<style>
	.full-image {
		box-sizing: border-box;
		display: grid;
		grid-template-rows: minmax(0, 1fr) auto;
		row-gap: var(--gap-md);
		margin: 0;
		padding: 0 0 var(--layout-margin-bottom);
		background: var(--color-slide-bg);
	}

	.frame {
		min-height: 0;
		background: var(--color-surface);
	}

	img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	/* 읽지 못한 그림의 자리. 그림이 채울 자리를 면 색 그대로 비워 둔다 */
	.unread {
		width: 100%;
		height: 100%;
	}

	figcaption {
		padding: 0 var(--layout-margin-right) 0 var(--layout-margin-left);
		font-size: var(--font-body-small);
		line-height: var(--leading-normal);
		text-align: var(--layout-title-align);
		word-break: keep-all;
		color: var(--color-text-secondary);
	}
</style>
