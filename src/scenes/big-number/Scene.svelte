<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas }: SceneInput = $props();

	const value = $derived(typeof props.value === 'string' ? props.value : '');
	const unit = $derived(typeof props.unit === 'string' ? props.unit : '');
	const description = $derived(typeof props.description === 'string' ? props.description : '');
</script>

<!--
	논리 캔버스 px 로 그린다. 숫자와 설명을 바깥 여백 안의 세로 가운데에 두고, 가로 정렬과 설명의 최대 너비는 제목 자리의 값을 따른다.
	숫자는 큰 숫자 역할의 글자 크기로, 단위는 그 옆 같은 기준선에 작게 둔다. 진행도와 무관한 낱장이라 data-progress-part 를 달지 않는다
-->
<section class="big-number" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<p class="figure">
		<span class="value" data-object-from="/value">{value}</span>
		{#if unit !== ''}
			<span class="unit" data-object-from={unit.trim() ? '/unit' : undefined}>{unit}</span>
		{/if}
	</p>
	{#if description !== ''}
		<p class="description" data-object-from={description.trim() ? '/description' : undefined}>{description}</p>
	{/if}
</section>

<style>
	.big-number {
		box-sizing: border-box;
		display: grid;
		align-content: center;
		justify-items: var(--layout-title-align);
		row-gap: var(--gap-md);
		padding: var(--layout-margin-top) var(--layout-margin-right) var(--layout-margin-bottom) var(--layout-margin-left);
		background: var(--color-slide-bg);
	}

	.figure {
		display: flex;
		align-items: baseline;
		column-gap: var(--spacing-3);
		max-width: 100%;
		margin: 0;
		font-family: var(--font-heading);
		font-weight: var(--font-weight-title);
		color: var(--color-accent);
	}

	.value {
		min-width: 0;
		font-size: var(--font-number-huge);
		line-height: var(--leading-snug);
		letter-spacing: var(--tracking-tight);
		white-space: nowrap;
	}

	.unit {
		flex: none;
		font-size: var(--font-size-3xl);
		line-height: var(--leading-snug);
	}

	.description {
		max-width: var(--layout-title-max-width);
		margin: 0;
		font-size: var(--font-subtitle);
		font-weight: var(--font-weight-subtitle);
		line-height: var(--leading-normal);
		text-align: var(--layout-title-align);
		word-break: keep-all;
		text-wrap: balance;
		color: var(--color-text-secondary);
	}
</style>
