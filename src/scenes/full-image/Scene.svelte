<script lang="ts">
	import { tick } from 'svelte';
	import { mediaReady, mediaUrl, pictureBorder, pictureFold, pictureSized, pictureView, useHold, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, mode, canvas }: SceneInput = $props();
	const hold = useHold();

	const image = $derived(typeof props.image === 'string' ? mediaUrl(props.image) : '');
	const caption = $derived(typeof props.caption === 'string' ? props.caption : '');
	const whole = $derived(props.fit === 'whole');

	// 그림 요소. 자리 표시로 바뀌어 그림이 내려가면 다시 null 이 된다
	let picture: HTMLImageElement | null = $state(null);
	// 읽지 못한 그림의 열쇠(방식과 주소). 지금 열쇠와 같은 동안에는 그림 자리에 자리 표시를 둔다
	let unread = $state('');
	const key = $derived(`${mode}\n${image}`);
	// 그림의 가로세로 비. 그림이 풀리기 전에는 자리 표시의 비다
	let ratio = $state(16 / 9);

	// 자른 그림에서 보일 부분. 자르지 않았으면 없다
	const crop = $derived({ zoom: Number(props.zoom), centerX: Number(props.centerX), centerY: Number(props.centerY) });
	const view = $derived(whole ? undefined : pictureView(crop, ratio));
	const cropped = $derived(view !== undefined);
	// 폭이나 높이를 적지 않은 SVG 는 거짓이다
	let sized = $state(true);

	// 방식이나 주소가 바뀌면 앞의 실패를 잊고 새로 읽는다
	$effect(() => {
		if (unread !== '' && unread !== key) unread = '';
	});

	// 그림이 풀려 그릴 수 있을 때까지 준비를 미룬다. 읽지 못하면 캡처에서는 준비가 실패로 끝나고, 발표와 편집에서는 그림을
	// 자리 표시로 바꾼 뒤에 준비된다. 그림이 내려간 뒤의 재실행은 준비를 미루지 않는다. 이 실행이 끝난 뒤(주소가 바뀌어 디코딩이
	// 끊긴 것 등)에 온 실패는 읽지 못한 것으로 세지 않는다
	$effect(() => {
		if (picture === null || image === '') return;
		const from = key;
		const shown = picture;
		const cut = cropped;
		let live = true;
		const decoding = shown.decode().then(
			() => undefined,
			(cause: unknown) => {
				if (live) throw cause;
			}
		);
		hold(
			mediaReady(decoding, mode).then(async (read) => {
				const known = !read || !cut || (await pictureSized(shown));
				if (!live) return;
				sized = known;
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

<!--
	논리 캔버스 px 로 그린다. 그림은 캔버스의 위와 양옆 끝까지 채우고(비율이 다르면 정한 중심을 남기고 잘라 낸다), 설명 한 줄은 그 아래
	바깥 여백 안에 둔다. 전체 보이기에서는 그림과 설명을 한 묶음으로 바깥 여백 안의 가운데에 놓고, 그림이 비율을 지키며 여백에 들
	만큼만 커진다. 설명의 가로 정렬은 둘 다 제목 자리의 값을 따른다. 진행도와 무관한 낱장이라 data-progress-part 를 달지 않는다.
	그림의 설명은 figcaption 이 읽는다. 같은 글을 대체 글로 또 두면 두 번 읽히므로 alt 는 비운다
-->
<figure class="full-image" class:whole class:plain={caption === ''} style:--scene-ratio={whole ? ratio : undefined} style:width="{canvas.width}px" style:height="{canvas.height}px">
	<div class="frame" class:cropped>
		{#if image !== ''}
			{#if unread === key}
				<div class="unread" data-media-unread data-object-from="/image"></div>
			{:else}
				<img
					bind:this={picture}
					src={image}
					alt=""
					class:redrawn={cropped && !sized}
					style:object-view-box={sized ? view : undefined}
					style:padding-left={cropped && !sized ? pictureFold : undefined}
					style:border-image={view && !sized ? pictureBorder(view, image) : undefined}
					data-object-from="/image"
				/>
			{/if}
		{/if}
	</div>
	{#if caption !== '' || !whole}
		<figcaption data-object-from={caption.trim() ? '/caption' : undefined}>{caption}</figcaption>
	{/if}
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

	/* 보일 부분을 틀의 비율로 셈한다 */
	.cropped {
		container-type: size;
	}

	img {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
	}

	/* 보일 부분을 테두리 그림이 그리므로 그림 요소의 내용은 접는다 */
	.redrawn {
		box-sizing: border-box;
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

	.whole {
		--scene-caption: calc(var(--font-body-small) * var(--leading-normal) + var(--gap-sm));
		/* 여백 안에 드는 그림의 너비. 설명은 이 너비에서 줄이 바뀐다 */
		--scene-drawn: min(100cqw, (100cqh - var(--scene-caption) - 2px) * var(--scene-ratio));
		container-type: size;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		gap: var(--gap-sm);
		padding: var(--layout-margin-top) var(--layout-margin-right) var(--layout-margin-bottom) var(--layout-margin-left);
	}

	.whole.plain {
		--scene-caption: 0px;
	}

	/* 좁은 그림의 설명이 한두 낱말마다 줄을 바꾸지 않게 묶음의 너비를 480px 까지는 둔다 */
	.whole .frame,
	.whole figcaption {
		width: max(var(--scene-drawn), 480px);
	}

	/* 설명이 두 줄이 되면 그만큼 낮아진다 */
	.whole .frame {
		container-type: size;
		display: grid;
		flex: 0 1 calc(var(--scene-drawn) / var(--scene-ratio) + 2px);
		justify-content: var(--layout-title-align);
		background: none;
	}

	/* 설명이 없으면 묶음의 너비를 지킬 까닭이 없다. 폭을 바꾼 그림도 가운데에 온다 */
	.whole.plain .frame {
		justify-content: center;
		width: var(--scene-drawn);
	}

	/* 편집기에서 그림의 폭을 바꾸면 틀이 그림의 높이를 따라, 설명이 그림 바로 아래에 온다 */
	.whole .frame:has(> :global([data-ph-width])) {
		container-type: normal;
		flex: none;
	}

	/* 0.1px 은 높이의 반올림 몫이다. 높이가 줄지 않은 그림은 자리의 너비를 그대로 쓴다 */
	.whole img {
		box-sizing: border-box;
		width: min(100cqw, (100cqh - 2px) * var(--scene-ratio) + 2.1px);
		height: auto;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
	}

	.whole .unread {
		box-sizing: border-box;
		width: 100cqw;
		aspect-ratio: var(--scene-ratio);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}

	.whole figcaption {
		flex: none;
		padding: 0;
		text-wrap: pretty;
	}
</style>
