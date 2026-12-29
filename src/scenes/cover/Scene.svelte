<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	import { sizeOf } from './size.ts';

	let { props, canvas }: SceneInput = $props();

	const textOf = (value: unknown): string => (typeof value === 'string' ? value : '');
	const title = $derived(textOf(props.title));
	const subtitle = $derived(textOf(props.subtitle));
	const speaker = $derived(textOf(props.speaker));
	const affiliation = $derived(textOf(props.affiliation));
	const date = $derived(textOf(props.date));
</script>

<!--
	논리 캔버스 px 로 그린다. 제목과 부제는 한 묶음으로 바깥 여백 안의 세로 가운데에, 발표자·소속·날짜는 아래 여백 위에 붙여 둔다. 발표자
	묶음에서 칸을 비우면 남은 줄이 아래로 내려오고, 제목은 움직이지 않는다. 부제를 비우면 제목이 가운데로 내려온다. 발표자 묶음이 커져
	닿을 만하면 제목이 위로 밀린다. 네 줄에 들지 않을 긴 제목은 슬라이드 제목과 같은 크기로 놓는다. 가로 정렬과 최대 너비는 제목 자리의 값을 따른다. 진행도와 무관한 낱장이라 data-progress-part 를 달지 않는다
-->
<section class="cover" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<div class="heading">
		<h1 class={sizeOf(title)} data-anchor="heading" data-object-from={title.trim() ? '/title' : undefined}>{title}</h1>
		{#if subtitle !== ''}
			<p class="subtitle" data-object-from={subtitle.trim() ? '/subtitle' : undefined}>{subtitle}</p>
		{/if}
	</div>
	{#if speaker !== '' || affiliation !== '' || date !== ''}
		<div class="by">
			{#if speaker !== ''}
				<p class="speaker" data-object-from={speaker.trim() ? '/speaker' : undefined}>{speaker}</p>
			{/if}
			{#if affiliation !== ''}
				<p data-object-from={affiliation.trim() ? '/affiliation' : undefined}>{affiliation}</p>
			{/if}
			{#if date !== ''}
				<p data-object-from={date.trim() ? '/date' : undefined}>{date}</p>
			{/if}
		</div>
	{/if}
</section>

<style>
	/* 위아래의 남는 높이가 같아 제목 묶음이 가운데에 선다. 아래 줄은 발표자 묶음보다 낮아지지 않는다 */
	.cover {
		box-sizing: border-box;
		display: grid;
		grid-template-rows: minmax(0, 1fr) auto minmax(max-content, 1fr);
		justify-items: var(--layout-title-align);
		padding: var(--layout-margin-top) var(--layout-margin-right) var(--layout-margin-bottom) var(--layout-margin-left);
		background: var(--color-slide-bg);
	}

	.heading {
		display: grid;
		grid-row: 2;
		justify-items: var(--layout-title-align);
		row-gap: var(--gap-md);
		max-width: var(--layout-title-max-width);
	}

	h1,
	p {
		margin: 0;
		text-align: var(--layout-title-align);
		text-wrap: balance;
		white-space: pre-line;
		word-break: keep-all;
	}

	h1 {
		font-family: var(--font-heading);
		font-size: var(--font-size-3xl);
		font-weight: var(--font-weight-title);
		line-height: var(--leading-title-hero);
		letter-spacing: var(--tracking-title-hero);
		color: var(--color-text-primary);
	}

	h1.long {
		font-size: var(--font-size-xl);
	}

	.subtitle {
		font-size: var(--font-subtitle);
		font-weight: var(--font-weight-subtitle);
		line-height: var(--leading-normal);
		color: var(--color-text-secondary);
	}

	.by {
		display: grid;
		grid-row: 3;
		align-self: end;
		justify-items: var(--layout-title-align);
		row-gap: var(--spacing-2);
		max-width: var(--layout-title-max-width);
		padding-top: var(--gap-lg);
		font-size: var(--font-size-base);
		line-height: var(--leading-normal);
		color: var(--color-text-secondary);
	}

	.speaker {
		font-size: var(--font-size-md);
		font-weight: var(--font-weight-semibold);
		color: var(--color-text-primary);
	}
</style>
