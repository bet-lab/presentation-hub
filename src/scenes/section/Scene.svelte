<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';

	let { props, canvas }: SceneInput = $props();

	const index = $derived(typeof props.index === 'string' ? props.index : '');
	const title = $derived(typeof props.title === 'string' ? props.title : '');
	const subtitle = $derived(typeof props.subtitle === 'string' ? props.subtitle : '');
</script>

<!--
	논리 캔버스 px 로 그린다. 간지는 면 색 바탕으로 내용 낱장과 갈린다. 번호는 제목 자리의 위(제목 위치)에, 제목과 부제는 아래 여백
	위에 붙여 둔다. 가로 정렬과 최대 너비는 제목 자리의 값을 따른다. 진행도와 무관한 낱장이라 data-progress-part 를 달지 않는다
-->
<section class="section" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<p class="index" data-object-from={index.trim() ? '/index' : undefined}>{index}</p>
	<div class="heading">
		<h2 data-object-from={title.trim() ? '/title' : undefined}>{title}</h2>
		{#if subtitle !== ''}
			<p class="subtitle" data-object-from={subtitle.trim() ? '/subtitle' : undefined}>{subtitle}</p>
		{/if}
	</div>
</section>

<style>
	.section {
		box-sizing: border-box;
		display: grid;
		grid-template-rows: auto minmax(0, 1fr);
		justify-items: var(--layout-title-align);
		padding: var(--layout-title-top) var(--layout-margin-right) var(--layout-margin-bottom) var(--layout-margin-left);
		background: var(--color-surface);
	}

	.index {
		margin: 0;
		font-family: var(--font-heading);
		font-size: var(--font-size-xl);
		font-weight: var(--font-weight-title);
		font-variant-numeric: tabular-nums;
		line-height: var(--leading-snug);
		color: var(--color-accent);
	}

	.heading {
		display: grid;
		align-self: end;
		justify-items: var(--layout-title-align);
		row-gap: var(--gap-sm);
		max-width: var(--layout-title-max-width);
	}

	h2 {
		margin: 0;
		font-family: var(--font-heading);
		font-size: var(--font-size-3xl);
		font-weight: var(--font-weight-title);
		line-height: var(--leading-title-hero);
		letter-spacing: var(--tracking-title-hero);
		text-align: var(--layout-title-align);
		white-space: pre-line;
		word-break: keep-all;
		text-wrap: balance;
		color: var(--color-text-primary);
	}

	.subtitle {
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
