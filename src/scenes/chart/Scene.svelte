<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	import { axisFor, bandCenter, barSlot, fromTop, tickText } from './scale.ts';

	let { props, canvas }: SceneInput = $props();

	const title = $derived(typeof props.title === 'string' ? props.title : '');
	const form = $derived(props.form === 'line' ? 'line' : 'bar');
	const categories = $derived(
		Array.isArray(props.categories) ? props.categories.map((c) => (typeof c === 'string' ? c : '')) : []
	);
	const names = $derived(Array.isArray(props.series) ? props.series.map((s) => (typeof s === 'string' ? s : '')) : []);
	// 계열마다 범주의 차례로 값 하나씩. 범주보다 모자라거나 수가 아닌 값은 빈 자리(null)다
	const rows = $derived(
		Array.isArray(props.values)
			? props.values.map((row) =>
					categories.map((_, i) => {
						const value: unknown = Array.isArray(row) ? row[i] : undefined;
						return typeof value === 'number' && Number.isFinite(value) ? value : null;
					})
				)
			: []
	);
	// 막대는 0 에서 서므로 0 을 축에 넣는다
	const axis = $derived(axisFor(rows.flat().filter((v) => v !== null), { zero: form === 'bar' }));
	/** 값의 세로 자리(그림 상자 높이의 백분율) */
	const y = (value: number): number => fromTop(value, axis) * 100;
	// 막대가 서는 기준선. 선의 축은 아래 끝이다
	const base = $derived(form === 'bar' ? y(0) : 100);
	/** 계열 j 의 색 차례(테마의 계열 색 여섯을 돌려 쓴다) */
	const tone = (j: number): string => `series-${(j % 6) + 1}`;
</script>

<!--
	논리 캔버스 px 로 그린다. 제목은 제목 자리에, 범례와 그림은 제목 아래 제목 간격만큼 떨어져 바깥 여백 안을 채운다. 축, 눈금선, 계열 색,
	눈금과 범례의 글자는 모두 테마의 차트 값을 읽는다. 그림의 점과 선은 그림 상자의 백분율로 놓아, 상자를 재지 않고도 처음 그린 화면부터
	자리가 맞는다. 눈금 글과 범주 글은 같은 백분율로 상자 옆과 아래에 놓는다. 진행도와 무관한 낱장이라 data-progress-part 를 달지 않는다
-->
<section class="chart" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h2>{title}</h2>
	<div class="body" class:legended={names.length > 0}>
		{#if names.length > 0}
			<ul class="legend">
				{#each names as name, j (j)}
					<li class={tone(j)}><span class="swatch" class:stroked={form === 'line'}></span>{name}</li>
				{/each}
			</ul>
		{/if}
		<div class="figure">
			{#each axis.ticks as value, i (i)}
				<span class="tick" style:top="{y(value)}%">{tickText(value, axis.step)}</span>
			{/each}
			<svg class="plot" aria-hidden="true">
				{#each axis.ticks as value, i (i)}
					<line class="grid" x1="0" x2="100%" y1="{y(value)}%" y2="{y(value)}%" />
				{/each}
				{#if form === 'bar'}
					{#each rows as row, j (j)}
						{#each row as value, i (i)}
							{#if value !== null}
								{@const slot = barSlot(i, categories.length, j, rows.length)}
								<rect
									class="bar {tone(j)}"
									data-object="막대"
									data-object-id="{j + 1}-{i + 1}"
									data-object-from="/values/{j}/{i}"
									data-object-범주={categories[i]}
									data-object-계열={names[j]}
									data-object-값={value}
									x="{slot.left * 100}%"
									y="{Math.min(y(value), base)}%"
									width="{slot.width * 100}%"
									height="{Math.abs(y(value) - base)}%"
								/>
							{/if}
						{/each}
					{/each}
				{/if}
				<line class="axis" x1="0" x2="100%" y1="{base}%" y2="{base}%" />
				{#if form === 'line'}
					{#each rows as row, j (j)}
						{#each row as value, i (i)}
							{@const next = row[i + 1]}
							{#if value !== null && next !== null && next !== undefined}
								<line
									class="segment {tone(j)}"
									x1="{bandCenter(i, categories.length) * 100}%"
									y1="{y(value)}%"
									x2="{bandCenter(i + 1, categories.length) * 100}%"
									y2="{y(next)}%"
								/>
							{/if}
						{/each}
						{#each row as value, i (i)}
							{#if value !== null}
								<circle
									class="point {tone(j)}"
									data-object="점"
									data-object-id="{j + 1}-{i + 1}"
									data-object-from="/values/{j}/{i}"
									data-object-범주={categories[i]}
									data-object-계열={names[j]}
									data-object-값={value}
									cx="{bandCenter(i, categories.length) * 100}%"
									cy="{y(value)}%"
									r="5"
								/>
							{/if}
						{/each}
					{/each}
				{/if}
			</svg>
			{#each categories as category, i (i)}
				<span
					class="category"
					style:left="{bandCenter(i, categories.length) * 100}%"
					style:max-width="{100 / categories.length}%">{category}</span
				>
			{/each}
		</div>
	</div>
</section>

<style>
	.chart {
		--scene-line-width: 3px;
		--scene-point-ring: 2px;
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
		white-space: pre-line;
		word-break: keep-all;
		text-wrap: balance;
		color: var(--color-text-primary);
	}

	.body {
		display: grid;
		grid-template-rows: minmax(0, 1fr);
		row-gap: var(--gap-md);
		min-height: 0;
	}

	.body.legended {
		grid-template-rows: auto minmax(0, 1fr);
	}

	/* 계열 색의 차례. 계열마다 그 색을 --scene-series 로 받는다 */
	.series-1 {
		--scene-series: var(--chart-series-1);
	}

	.series-2 {
		--scene-series: var(--chart-series-2);
	}

	.series-3 {
		--scene-series: var(--chart-series-3);
	}

	.series-4 {
		--scene-series: var(--chart-series-4);
	}

	.series-5 {
		--scene-series: var(--chart-series-5);
	}

	.series-6 {
		--scene-series: var(--chart-series-6);
	}

	.legend {
		display: flex;
		flex-wrap: wrap;
		gap: var(--spacing-3) var(--gap-md);
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.legend li {
		display: flex;
		align-items: center;
		column-gap: var(--spacing-2);
		font-size: var(--chart-label-font-size);
		line-height: var(--leading-normal);
		color: var(--chart-label-color);
	}

	/* 범례의 색 표지: 막대는 작은 네모, 선은 선 두께의 짧은 선 */
	.swatch {
		flex: none;
		width: 12px;
		height: 12px;
		background: var(--scene-series);
	}

	.swatch.stroked {
		width: 24px;
		height: var(--scene-line-width);
		border-radius: var(--radius-full);
	}

	/*
	 * 눈금 글은 그림의 왼쪽 칸에, 범주 글은 그림 아래 칸에 겹쳐 둔다. 칸 안에서 제자리에 두고 그 칸 높이·너비의 백분율만큼 옮기므로
	 * 눈금 칸의 너비는 가장 긴 눈금 글을 따른다
	 */
	.figure {
		display: grid;
		grid-template-columns: auto minmax(0, 1fr);
		grid-template-rows: minmax(0, 1fr) auto;
		column-gap: var(--gap-sm);
		row-gap: var(--spacing-3);
		min-height: 0;
		font-variant-numeric: var(--chart-font-variant-numeric);
	}

	.tick {
		position: relative;
		grid-area: 1 / 1;
		align-self: start;
		justify-self: end;
		font-size: var(--chart-tick-font-size);
		line-height: var(--leading-snug);
		white-space: nowrap;
		color: var(--chart-tick-color);
		transform: translateY(-50%);
	}

	.plot {
		grid-area: 1 / 2;
		display: block;
		width: 100%;
		height: 100%;
		overflow: visible;
	}

	.category {
		position: relative;
		grid-area: 2 / 2;
		justify-self: start;
		box-sizing: border-box;
		padding: 0 var(--spacing-1);
		font-size: var(--chart-label-font-size);
		line-height: var(--leading-snug);
		text-align: center;
		/* 어절 사이에서 줄을 바꾸고, 범주 칸보다 긴 어절만 칸 안에서 끊어 이웃 범주 글과 겹치지 않게 한다 */
		word-break: keep-all;
		overflow-wrap: anywhere;
		color: var(--chart-label-color);
		transform: translateX(-50%);
	}

	.grid {
		stroke: var(--chart-grid-color);
		stroke-width: var(--chart-grid-width);
	}

	.axis {
		stroke: var(--chart-axis-color);
		stroke-width: var(--chart-axis-width);
	}

	.bar {
		fill: var(--scene-series);
	}

	.segment {
		stroke: var(--scene-series);
		stroke-width: var(--scene-line-width);
		stroke-linecap: round;
	}

	.point {
		fill: var(--scene-series);
		stroke: var(--color-slide-bg);
		stroke-width: var(--scene-point-ring);
	}
</style>
