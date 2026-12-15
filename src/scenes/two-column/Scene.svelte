<script lang="ts">
	import { mediaUrl, useHold, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas }: SceneInput = $props();
	const hold = useHold();

	const title = $derived(typeof props.title === 'string' ? props.title : '');
	const points = $derived(
		Array.isArray(props.points) ? props.points.map((point) => (typeof point === 'string' ? point : '')) : []
	);
	const image = $derived(typeof props.image === 'string' ? mediaUrl(props.image) : '');
	const caption = $derived(typeof props.caption === 'string' ? props.caption : '');

	let picture: HTMLImageElement | undefined = $state();

	// 그림이 풀려 그릴 수 있을 때까지 준비를 미룬다. 그림을 읽지 못해도 장면은 그린 대로 둔다
	$effect(() => {
		if (picture !== undefined && image !== '') hold(picture.decode().catch(() => {}));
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
					<img bind:this={picture} src={image} alt="" width="964" height="484" />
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

	figcaption {
		font-size: var(--font-body-small);
		line-height: var(--leading-normal);
		word-break: keep-all;
		color: var(--color-text-secondary);
	}
</style>
