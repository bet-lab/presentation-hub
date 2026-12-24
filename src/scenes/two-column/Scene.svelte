<script lang="ts">
	import { tick } from 'svelte';
	import { mediaReady, mediaUrl, useHold, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, mode, canvas }: SceneInput = $props();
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

<!--
	논리 캔버스 px 로 그린다. 제목은 제목 자리(위 여백, 정렬, 최대 너비)에, 두 단은 제목 아래 제목 간격만큼 떨어져 바깥 여백 안을
	단 간격으로 나눈다. 진행도와 무관한 낱장이라 data-progress-part 를 달지 않는다.
	그림의 설명은 figcaption 이 읽는다. 같은 글을 대체 글로 또 두면 두 번 읽히므로 alt 는 비운다
-->
<section class="two-column" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h2>{title}</h2>
	<div class="columns">
		<div class="column" data-column>
			<ul class="points">
				{#each points as point, i (i)}
					<li>{point}</li>
				{/each}
			</ul>
		</div>
		<div class="column" data-column>
			{#if image !== ''}
				<figure>
					{#if unread === key}
						<div class="unread" data-media-unread data-object-from="/image"></div>
					{:else}
						<img bind:this={picture} src={image} alt="" width="964" height="484" data-object-from="/image" />
					{/if}
					<figcaption>{caption}</figcaption>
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
		font-size: var(--font-title-large);
		font-weight: var(--font-weight-title);
		line-height: var(--leading-title-content);
		letter-spacing: var(--tracking-title-content);
		text-align: var(--layout-title-align);
		word-break: keep-all;
		text-wrap: balance;
		color: var(--color-text-primary);
	}

	.columns {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		column-gap: var(--layout-column-gap);
		min-height: 0;
	}

	.column {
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
		display: grid;
		gap: var(--gap-sm);
		margin: 0;
	}

	img {
		display: block;
		width: 100%;
		height: auto;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
	}

	/* 읽지 못한 그림의 자리. 그림이 놓일 크기와 테두리를 그대로 두고 안을 비운다 */
	.unread {
		box-sizing: border-box;
		aspect-ratio: 964 / 484;
		border: 1px solid var(--color-border);
		border-radius: var(--radius-md);
		background: var(--color-surface);
	}

	figcaption {
		font-size: var(--font-body-small);
		line-height: var(--leading-normal);
		word-break: keep-all;
		color: var(--color-text-secondary);
	}
</style>
