<script lang="ts">
	import { tick } from 'svelte';
	import { MarkedText, mediaReady, mediaUrl, useHold, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, marks, mode, canvas }: SceneInput = $props();
	const hold = useHold();

	const title = $derived(typeof props.title === 'string' ? props.title : '');
	const points = $derived(
		Array.isArray(props.points) ? props.points.map((point) => (typeof point === 'string' ? point : '')) : []
	);
	const image = $derived(typeof props.image === 'string' ? mediaUrl(props.image) : '');
	const caption = $derived(typeof props.caption === 'string' ? props.caption : '');

	// 그림 요소. 자리 표시로 바뀌어 그림이 내려가면 다시 null 이 된다
	let picture: HTMLImageElement | null = $state(null);
	// 읽지 못한 그림의 열쇠(방식과 주소). 지금 열쇠와 같은 동안에는 그림 자리에 자리 표시를 둔다
	let unread = $state('');
	const key = $derived(`${mode}\n${image}`);
	// 그림의 가로세로 비. 그림이 풀리기 전에는 자리 표시의 비다
	let ratio = $state(964 / 484);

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

<!--
	논리 캔버스 px 로 그린다. 제목은 제목 자리(위 여백, 정렬, 최대 너비)에, 두 단은 제목 아래 제목 간격만큼 떨어져 바깥 여백 안을
	단 간격으로 나눈다. 그림은 단의 너비를 채우고, 그러면 설명까지 아래 여백을 넘을 만큼 세로로 긴 그림은 남은 높이에 맞춰 줄인다.
	진행도와 무관한 낱장이라 data-progress-part 를 달지 않는다.
	그림의 설명은 figcaption 이 읽는다. 같은 글을 대체 글로 또 두면 두 번 읽히므로 alt 는 비운다
-->
<section class="two-column" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h2 data-object-from={title.trim() ? '/title' : undefined}><MarkedText {marks} at="/title" text={title} /></h2>
	<div class="columns">
		<div class="column" data-column>
			<ul class="points">
				{#each points as point, i (i)}
					<li
						data-object={point.trim() ? '요점' : undefined}
						data-object-id={point.trim() ? i + 1 : undefined}
						data-object-from={point.trim() ? `/points/${i}` : undefined}
					><span><MarkedText {marks} at={`/points/${i}`} text={point} /></span></li>
				{/each}
			</ul>
		</div>
		<div class="column" data-column>
			{#if image !== ''}
				<figure style:--scene-ratio={ratio}>
					<div class="frame">
						{#if unread === key}
							<div class="unread" data-media-unread data-object-from="/image"></div>
						{:else}
							<img bind:this={picture} src={image} alt="" width="964" height="484" data-object-from="/image" data-object-설명={caption || undefined} />
						{/if}
					</div>
					<figcaption data-object-from={caption.trim() ? '/caption' : undefined}>{caption}</figcaption>
				</figure>
			{/if}
		</div>
	</div>
</section>

<style>
	.two-column {
		box-sizing: border-box;
		display: grid;
		grid-template-rows: auto minmax(0, 1fr);
		row-gap: var(--layout-title-gap);
		padding: var(--layout-title-top) var(--layout-margin-right) var(--layout-margin-bottom) var(--layout-margin-left);
		background: var(--color-slide-bg);
	}

	h2 {
		justify-self: var(--layout-title-align);
		max-width: var(--layout-title-max-width);
		margin: 0;
		font-family: var(--font-heading);
		font-size: var(--font-size-xl);
		font-weight: var(--font-weight-title);
		line-height: var(--leading-title-content);
		letter-spacing: var(--tracking-title-content);
		text-align: var(--layout-title-align);
		white-space: pre-line;
		word-break: keep-all;
		text-wrap: balance;
		color: var(--color-text-primary);
	}

	.columns {
		display: grid;
		grid-template-rows: minmax(0, 1fr);
		grid-template-columns: repeat(2, minmax(0, 1fr));
		column-gap: var(--layout-column-gap);
		min-height: 0;
	}

	.column {
		container-type: inline-size;
		min-width: 0;
		min-height: 0;
	}

	.points {
		display: grid;
		gap: var(--list-item-gap);
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.points li {
		display: grid;
		grid-template-columns: 12px minmax(0, 1fr);
		column-gap: var(--gap-md);
		align-items: baseline;
		font-size: var(--font-size-md);
		line-height: var(--list-line-height);
		word-break: keep-all;
		text-wrap: balance;
		color: var(--color-text-primary);
	}

	/* 요점 표지: 강조색의 작은 네모 */
	.points li::before {
		content: '';
		width: 12px;
		height: 12px;
		background: var(--color-accent);
		transform: translateY(-4px);
	}

	figure {
		--scene-ratio: 1;
		display: flex;
		flex-direction: column;
		gap: var(--gap-sm);
		max-height: 100%;
		margin: 0;
	}

	/* 단의 너비를 채운 그림의 높이(위아래 테두리 2px 까지). 설명과 함께 단에 들지 않으면 줄어든다 */
	.frame {
		container-type: size;
		flex: 0 1 calc(100cqi / var(--scene-ratio) + 2px);
		min-height: 0;
	}

	/* 편집기에서 그림의 폭을 바꾸면 틀이 그림의 높이를 따라, 설명이 그림 바로 아래에 온다 */
	.frame:has(> :global([data-ph-width])) {
		container-type: normal;
		flex: none;
	}

	/* 0.1px 은 높이의 반올림 몫이다. 높이가 줄지 않은 그림은 단의 너비를 그대로 쓴다 */
	img {
		display: block;
		width: min(100cqw, (100cqh - 2px) * var(--scene-ratio) + 0.1px);
		height: auto;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
	}

	/* 읽지 못한 그림의 자리. 그림이 놓일 크기와 테두리를 그대로 두고 안을 비운다 */
	.unread {
		box-sizing: border-box;
		height: 100%;
		aspect-ratio: var(--scene-ratio);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}

	figcaption {
		flex: none;
		font-size: var(--font-body-small);
		line-height: var(--leading-normal);
		word-break: keep-all;
		color: var(--color-text-secondary);
	}
</style>
