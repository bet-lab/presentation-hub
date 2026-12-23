<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	import { dotsOf } from './field.ts';
	import { lettersOf, litAt, sizeOf } from './letters.ts';

	/** 점들이 도는 빠르기(도/초). 다섯 분에 한 바퀴다 */
	const SPIN = 1.2;

	/** 글이 한쪽에 붙은 테마에서 무늬의 가운데가 캔버스 가운데에서 비켜나는 거리(px) */
	const SHIFT = 280;

	let { props, progress, time, seed, canvas }: SceneInput = $props();

	const label = $derived(typeof props.label === 'string' ? props.label.trim() : '');
	const question = $derived(typeof props.question === 'string' ? props.question.trim() : '');
	const letters = $derived(lettersOf(question));
	const size = $derived(sizeOf(letters));
	const centerX = $derived(canvas.width / 2 + SHIFT);
	const centerY = $derived(canvas.height / 2);
	const dots = $derived(dotsOf(seed, Math.hypot(centerX, centerY)));
</script>

<!--
	논리 캔버스 px 로 그린다. 문장은 바깥 여백 안에서 세로 가운데에 놓이고, 가로 정렬과 최대 너비는 제목 자리의 값을 따른다.
	글자는 처음부터 모두 제자리에 흐리게 놓이고 진행도에 따라 앞에서부터 선명해진다. 색만 바뀌므로 줄은 움직이지 않는다.
	뒤의 점들은 장면 시각으로 돌아 진행도와 무관하므로 data-progress-part 를 달지 않는다. 한 프레임에 바뀌는 것은 묶음의 각도 하나다.
	문장 둘레에는 바탕색을 번지게 깔아, 점이 글자 뒤를 지나지 않는다
-->
<section class="key-question" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<div class="backdrop" aria-hidden="true">
		<svg class="field" width={canvas.width + 2 * SHIFT} height={canvas.height}>
			<g transform="translate({centerX} {centerY}) rotate({time * SPIN})">
				{#each dots as dot, i (i)}
					<circle class:accent={dot.accent} cx={dot.x} cy={dot.y} r={dot.r} opacity={dot.accent ? 1 : dot.tone} />
				{/each}
			</g>
		</svg>
	</div>
	<div class="statement">
		{#if label !== ''}
			<p class="label">{label}</p>
		{/if}
		<h2 class={size} aria-label={question}>
			<span class="veil" aria-hidden="true"><span><span>{question}</span></span></span>
			<span aria-hidden="true" data-progress-part="question"
				>{#each letters as letter, i (i)}<span class="letter" style:--scene-lit={litAt(progress, i, letters.length)}
						>{letter}</span
					>{/each}</span
			>
		</h2>
	</div>
</section>

<style>
	.key-question {
		position: relative;
		box-sizing: border-box;
		display: grid;
		align-content: center;
		padding: var(--layout-margin-top) var(--layout-margin-right) var(--layout-margin-bottom) var(--layout-margin-left);
		overflow: hidden;
		background: var(--color-slide-bg);
	}

	/*
	 * 도는 무늬의 자리. 캔버스보다 넓은 상자를 제목 정렬대로 놓아, 글이 가운데면 무늬도 가운데에, 글이 한쪽에 붙으면 무늬의
	 * 가운데가 그 반대쪽에 온다. 위아래 여백에서는 무늬가 옅어져 쪽 번호와 출처 뒤가 비어 있다
	 */
	.backdrop {
		position: absolute;
		inset: 0;
		display: grid;
		grid-template: 100% / 100%;
		overflow: hidden;
	}

	.backdrop::after {
		content: '';
		grid-area: 1 / 1;
		background:
			linear-gradient(to top, var(--color-slide-bg) calc(var(--layout-margin-bottom) * 0.7), transparent calc(var(--layout-margin-bottom) * 1.5)),
			linear-gradient(to bottom, var(--color-slide-bg), transparent var(--layout-margin-top));
	}

	.field {
		grid-area: 1 / 1;
		justify-self: var(--layout-title-align);
	}

	circle {
		fill: var(--color-text-muted);
	}

	circle.accent {
		fill: var(--color-accent);
	}

	.statement {
		--scene-veil: 36px;
		isolation: isolate;
		position: relative;
		display: grid;
		justify-self: var(--layout-title-align);
		justify-items: var(--layout-title-align);
		row-gap: var(--gap-md);
		max-width: var(--layout-title-max-width);
		text-align: var(--layout-title-align);
		word-break: keep-all;
		text-wrap: balance;
	}

	/*
	 * 글 뒤를 비우는 바탕. 줄마다 글의 너비만큼 바탕색을 깔고 가장자리를 번지게 한다. 같은 글을 같은 너비로 한 번 더 놓아 줄이 문장과
	 * 같은 자리에서 바뀌고, 문장보다 뒤에 그려져 앞줄의 글자를 덮지 않는다. 이 글은 자리만 차지하고 칠하지 않는다. 투명한 색으로
	 * 칠하면 PDF 의 글에 질문이 두 번 담긴다
	 */
	.veil {
		position: absolute;
		inset: 0;
		z-index: -1;
	}

	.veil > span > span {
		visibility: hidden;
	}

	.label,
	.veil > span {
		background: var(--color-slide-bg);
		box-shadow: 0 0 var(--scene-veil) var(--scene-veil) var(--color-slide-bg);
		box-decoration-break: clone;
		-webkit-box-decoration-break: clone;
	}

	.label,
	h2 {
		position: relative;
		margin: 0;
	}

	.label {
		font-size: var(--font-size-md);
		font-weight: var(--font-weight-semibold);
		line-height: var(--leading-snug);
		color: var(--color-accent);
	}

	h2 {
		font-family: var(--font-heading);
		font-weight: var(--font-weight-title);
		line-height: var(--leading-snug);
		letter-spacing: var(--tracking-title-content);
	}

	.short {
		font-size: var(--font-size-5xl);
	}

	.medium {
		font-size: var(--font-size-4xl);
	}

	.long {
		font-size: var(--font-size-3xl);
	}

	/* 흐린 색은 글자색과 바탕색을 섞어 어느 테마에서나 큰 글자의 대비(3:1)를 지킨다 */
	.letter {
		--scene-lit: 0;
		--scene-dim: color-mix(in srgb, var(--color-text-primary) 54%, var(--color-slide-bg));
		color: color-mix(in srgb, var(--color-text-primary) calc(var(--scene-lit) * 100%), var(--scene-dim));
	}
</style>
