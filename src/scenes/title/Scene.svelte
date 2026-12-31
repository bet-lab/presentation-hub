<script lang="ts">
	import { MarkedText, type SceneInput } from '@presentation-hub/scene-kit';

	let { props, marks, canvas }: SceneInput = $props();

	const title = $derived(typeof props.title === 'string' ? props.title : '');
</script>

<!--
	논리 캔버스 px 로 그린다. 자리는 테마의 배치 값으로 잡는다: 바깥 여백 안에서 세로 가운데에 두고, 가로 정렬과 최대 너비는 제목 자리의
	값을 따른다. 진행도와 무관한 낱장이라 data-progress-part 를 달지 않는다
-->
<section class="title" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h1 data-anchor="heading" data-object-from={title.trim() ? '/title' : undefined}><MarkedText {marks} at="/title" text={title} /></h1>
</section>

<style>
	.title {
		box-sizing: border-box;
		display: grid;
		align-content: center;
		padding: var(--layout-margin-top) var(--layout-margin-right) var(--layout-margin-bottom) var(--layout-margin-left);
		background: var(--color-slide-bg);
	}

	h1 {
		justify-self: var(--layout-title-align);
		max-width: var(--layout-title-max-width);
		margin: 0;
		font-family: var(--font-heading);
		font-size: var(--font-size-3xl);
		font-weight: var(--font-weight-title);
		line-height: var(--leading-title-hero);
		letter-spacing: var(--tracking-title-hero);
		text-align: var(--layout-title-align);
		text-wrap: balance;
		white-space: pre-line;
		word-break: keep-all;
		color: var(--color-text-primary);
	}
</style>
