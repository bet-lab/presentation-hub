<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	import Picture from './Picture.svelte';

	let { props, mode, canvas }: SceneInput = $props();

	const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
	/** 그림 칸의 값. 없음을 골랐거나 아직 매체를 고르지 않았으면 null 이다 */
	const pictureOf = (value: unknown): { src: string; alt: string } | null => {
		if (typeof value !== 'object' || value === null || !('src' in value)) return null;
		return typeof value.src === 'string' && value.src !== ''
			? { src: value.src, alt: 'alt' in value ? textOf(value.alt) : '' }
			: null;
	};

	const title = $derived(textOf(props.title));
	const sides = $derived([
		{
			key: 'left',
			label: '왼쪽',
			name: textOf(props.leftName),
			text: textOf(props.leftText),
			picture: pictureOf(props.leftPicture),
			conclusion: textOf(props.leftConclusion),
			color: textOf(props.leftColor)
		},
		{
			key: 'right',
			label: '오른쪽',
			name: textOf(props.rightName),
			text: textOf(props.rightText),
			picture: pictureOf(props.rightPicture),
			conclusion: textOf(props.rightConclusion),
			color: textOf(props.rightColor)
		}
	]);
	// 한쪽에만 그림이 있어도 두 쪽의 결론이 같은 높이에 놓이게 그림의 자리를 함께 둔다
	const pictured = $derived(sides.some((side) => side.picture !== null));
</script>

<!--
	논리 캔버스 px 로 그린다. 제목은 제목 자리에 놓고, 그 아래를 두 단으로 나눈다. 두 쪽은 이름, 설명, 그림, 결론의 줄을 함께 써서
	(subgrid) 한쪽 글이 길어도 같은 부분이 같은 높이에서 시작한다. 상자 없이 여백과 색으로만 가른다. 그림이 없으면 글을 한 단계 키워
	남은 높이의 가운데에 놓는다. 진행도와 무관한 슬라이드라 data-progress-part 를 달지 않는다
-->
<section class="comparison" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h2 data-object-from={title ? '/title' : undefined}>{title}</h2>
	<div class="sides" class:pictured>
		{#each sides as side, i (i)}
			{const context = $derived({ 'data-object-쪽': side.label, 'data-object-이름': side.name || undefined })}
			<section class="side" style:--scene-side="var({side.color})">
				<h3
					data-object={side.name ? '비교 이름' : undefined}
					data-object-id={side.name ? side.label : undefined}
					data-object-from={side.name ? `/${side.key}Name` : undefined}
					{...context}
				>{side.name}</h3>
				<p
					class="text"
					data-object={side.text ? '비교 설명' : undefined}
					data-object-id={side.text ? side.label : undefined}
					data-object-from={side.text ? `/${side.key}Text` : undefined}
					{...context}
				>{side.text}</p>
				{#if pictured}
					<div class="picture">
						{#if side.picture !== null}
							<Picture src={side.picture.src} alt={side.picture.alt} from="/{side.key}Picture/src" side={side.label} name={side.name} {mode} />
						{/if}
					</div>
				{/if}
				<p
					class="conclusion"
					data-object={side.conclusion ? '비교 결론' : undefined}
					data-object-id={side.conclusion ? side.label : undefined}
					data-object-from={side.conclusion ? `/${side.key}Conclusion` : undefined}
					{...context}
				>{side.conclusion}</p>
			</section>
		{/each}
	</div>
</section>

<style>
	.comparison {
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

	/* 글이 남은 높이보다 길면 아래로만 넘친다. 가운데에 두면 위로도 넘쳐 제목을 덮는다 */
	.sides {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		grid-template-rows: repeat(3, auto);
		align-content: safe center;
		column-gap: var(--gap-xl);
		min-height: 0;
	}

	/* 그림은 글에 밀려도 알아볼 크기(120px)로 남는다 */
	.sides.pictured {
		grid-template-rows: auto auto minmax(calc(120px + var(--gap-md)), 1fr) auto;
		align-content: stretch;
	}

	.side {
		--scene-side: var(--color-accent);
		display: grid;
		grid-row: 1 / -1;
		grid-template-rows: subgrid;
		min-width: 0;
		min-height: 0;
	}

	h3,
	p {
		margin: 0;
		word-break: keep-all;
		text-wrap: balance;
	}

	h3 {
		font-family: var(--font-heading);
		font-size: var(--font-size-lg);
		font-weight: var(--font-weight-semibold);
		line-height: var(--leading-snug);
		color: var(--scene-side);
	}

	.text {
		margin-top: var(--spacing-2);
		font-size: var(--font-size-base);
		line-height: var(--leading-normal);
		color: var(--color-text-secondary);
	}

	.picture {
		min-height: 0;
		margin-top: var(--gap-md);
	}

	.conclusion {
		margin-top: var(--gap-md);
		font-family: var(--font-heading);
		font-size: var(--font-size-2xl);
		font-weight: var(--font-weight-title);
		line-height: var(--leading-snug);
		color: var(--scene-side);
	}

	/* 그림이 없으면 글만으로 화면을 채운다 */
	.sides:not(.pictured) {
		& h3 {
			font-size: var(--font-size-xl);
		}

		& .text {
			margin-top: var(--spacing-4);
			font-size: var(--font-size-lg);
		}

		& .conclusion {
			margin-top: var(--gap-lg);
			font-size: var(--font-size-3xl);
		}
	}
</style>
