<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	import { legendWidth, linesOf, nameRoom, placeLabels, standsBeside, valueStep, type Block, type Side, type ValueMark } from './labels.ts';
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
	const xName = $derived(typeof props.xName === 'string' ? props.xName : '');
	/** 세로축 이름과 단위. 이름이 없으면 단위만 적는다 */
	const yName = $derived.by(() => {
		const name = typeof props.yName === 'string' ? props.yName : '';
		const unit = typeof props.unit === 'string' ? props.unit : '';
		return name !== '' && unit !== '' ? `${name} (${unit})` : name + unit;
	});
	/** 세로축 이름이 보이는 칸 */
	const yFrom = $derived(props.yName === undefined || props.yName === '' ? '/unit' : '/yName');
	/** 범례를 그림의 오른쪽에 두는가. 아니면 그림 위에 가로로 늘어놓는다 */
	const legendRight = $derived(props.legendPlace === 'right');
	/** 그림의 어림 높이. 세운 세로축 이름이 쓸 수 있는 길이이고, 값 글도 이 높이로 겹치는지 본다 */
	const room = $derived(nameRoom(title, legendRight ? [] : names, canvas));
	/** 세로축 이름을 눈금 옆에 세우는가. 아니면 축 위에 눕힌다 */
	const beside = $derived(yName !== '' && standsBeside(props.yNamePlace, yName, room));
	// 1부터 센 계열의 차례를 0부터 센 자리로. 0 이나 없는 계열이면 강조가 없다
	const focus = $derived(typeof props.focus === 'number' && rows[Math.round(props.focus) - 1] !== undefined ? Math.round(props.focus) - 1 : -1);
	/** 계열 j 의 색 차례(테마의 계열 색 여섯을 돌려 쓴다). 다른 계열을 강조하면 옅게 그린다 */
	const tone = (j: number): string => `series-${(j % 6) + 1}${focus !== -1 && focus !== j ? ' faded' : ''}`;

	/** 값 글 하나를 놓아 볼 쪽. 막대는 끝의 바깥쪽이고, 점은 이웃보다 낮은 골이면 아래를 먼저 본다 */
	function sidesOf(row: readonly (number | null)[], i: number): readonly Side[] {
		const value = row[i] ?? 0;
		if (form === 'bar') return value < 0 ? ['below'] : ['above'];
		const higher = [row[i - 1], row[i + 1]].filter((next) => next !== null && next !== undefined).map((next) => next > value);
		return higher.length > 0 && higher.every((is) => is) ? ['below', 'above'] : ['above', 'below'];
	}
	const values = $derived.by(() => {
		if (props.showValues !== true) return { small: false, labels: [], low: false };
		const step = valueStep(rows.flat().filter((v) => v !== null));
		const marks: ValueMark[] = [];
		const blocks: Block[] = [];
		for (const [j, row] of rows.entries()) {
			for (const [i, value] of row.entries()) {
				if (value === null) continue;
				const slot = form === 'bar' ? barSlot(i, categories.length, j, rows.length) : { left: bandCenter(i, categories.length) - 0.007, width: 0.014 };
				const [top, bottom] = form === 'bar' ? [Math.min(y(value), base), Math.max(y(value), base)] : [y(value) - 2, y(value) + 2];
				blocks.push({ series: j, category: i, left: slot.left, right: slot.left + slot.width, top: top / 100, bottom: bottom / 100 });
				marks.push({ series: j, category: i, text: tickText(value, step), x: slot.left + slot.width / 2, y: y(value) / 100, sides: sidesOf(row, i) });
			}
		}
		// 강조한 계열의 값을 먼저 놓는다. 오른쪽 범례와 세운 이름은 그 칸과 사이만큼 그림의 폭을 줄인다
		marks.sort((a, b) => Number(b.series === focus) - Number(a.series === focus));
		const width = canvas.width - 240 - (legendRight ? legendWidth(names, canvas) : 0) - (beside ? 18 + 30 * linesOf(yName, room) : 0);
		return placeLabels(marks, blocks, { width, height: room });
	});
</script>

<!--
	논리 캔버스 px 로 그린다. 제목은 제목 자리에, 범례와 그림은 제목 아래 제목 간격만큼 떨어져 바깥 여백 안을 채운다. 축, 눈금선,
	계열 색, 글자는 모두 테마의 차트 값을 읽는다. 글자의 강약은 축 이름, 눈금, 범례의 차례이고, 글마다 제 역할을 data-plot-text 로 밝혀 덱 검사가
	그 차례를 본다. 그림의 점과 선은 그림 상자의 백분율로 놓아, 상자를 재지 않고도 처음 그린 화면부터
	자리가 맞는다. 범례는 그림 위에 가로로 늘어놓고, 사람이 고르면 그림의 오른쪽에 세로로 둔다. 눈금 글과 범주 글은 같은 백분율로 상자 옆과 아래에 놓는다. 세로축 이름은 눈금 옆에 세우고, 자리가 모자라거나 사람이 고르면
	축 위에 눕힌다. 값 글은 막대 끝과 점의 바깥에 놓고, 겹칠 만하면 작게 적거나 뺀다. 강조한 계열이 있으면 나머지 계열을 옅게 그린다.
	진행도와 무관한 낱장이라 data-progress-part 를 달지 않는다
-->
<section class="chart" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h2 data-object-from={title.trim() ? '/title' : undefined}>{title}</h2>
	<div class="body" class:legended={names.length > 0} class:legend-right={legendRight} class:named={yName !== '' && !beside}>
		{#if names.length > 0}
			<ul class="legend" data-plot-text="legend">
				{#each names as name, j (j)}
					<li class={tone(j)} class:focused={j === focus} data-object-from={name.trim() ? `/series/${j}` : undefined}><span class="swatch" class:stroked={form === 'line'}></span>{name}</li>
				{/each}
			</ul>
		{/if}
		{#if yName !== '' && !beside}
			<p class="axis-name" data-plot-text="axis-name" data-object-from={yFrom}>{yName}</p>
		{/if}
		<div class="figure" class:valued={values.labels.length > 0} class:sunken={values.low || (form === 'bar' && values.labels.some(({ side }) => side === 'below'))}>
			{#snippet ticks()}
				{#each axis.ticks as value, i (i)}
					<span class="tick" data-plot-text="tick" style:top="{y(value)}%">{tickText(value, axis.step)}</span>
				{/each}
			{/snippet}
			{#if beside}
				<div class="scale">
					<p class="axis-name upright" data-plot-text="axis-name" data-object-from={yFrom}>{yName}</p>
					{@render ticks()}
				</div>
			{:else}
				{@render ticks()}
			{/if}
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
				{#each values.labels as { series, category, text, x, y, side } (`${series}-${category}`)}
					<text
						class="value {side}"
						data-plot-text={series === focus ? 'value-strong' : 'value'}
						class:small={values.small}
						class:focused={series === focus}
						class:faded={focus !== -1 && series !== focus}
						x="{x * 100}%"
						y="{y * 100}%">{text}</text
					>
				{/each}
			</svg>
			{#each categories as category, i (i)}
				<span
					class="category"
					data-object-from={category.trim() ? `/categories/${i}` : undefined}
					class:scaled={form === 'line'}
					data-plot-text={form === 'line' ? 'tick' : 'axis-name'}
					style:left="{bandCenter(i, categories.length) * 100}%"
					style:max-width="{100 / categories.length}%">{category}</span
				>
			{/each}
			{#if xName !== ''}
				<p class="axis-name across" data-plot-text="axis-name" data-object-from="/xName">{xName}</p>
			{/if}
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

	.body {
		display: grid;
		grid-template: 'figure' minmax(0, 1fr) / minmax(0, 1fr);
		gap: var(--gap-md) var(--gap-lg);
		min-height: 0;
	}

	.body.legended {
		grid-template: 'legend' auto 'figure' minmax(0, 1fr) / minmax(0, 1fr);
	}

	.body.legended.legend-right {
		grid-template: 'figure legend' minmax(0, 1fr) / minmax(0, 1fr) fit-content(28%);
	}

	.body.named {
		grid-template: 'name' auto 'figure' minmax(0, 1fr) / minmax(0, 1fr);
	}

	.body.legended.named {
		grid-template: 'legend' auto 'name' auto 'figure' minmax(0, 1fr) / minmax(0, 1fr);
	}

	.body.legended.legend-right.named {
		grid-template: 'name .' auto 'figure legend' minmax(0, 1fr) / minmax(0, 1fr) fit-content(28%);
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

	/* 선과 막대를 가리지 않게 그림의 바깥에 둔다 */
	.legend {
		display: flex;
		flex-wrap: wrap;
		grid-area: legend;
		gap: var(--spacing-3) var(--gap-md);
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.legend-right .legend {
		flex-flow: column;
		/* 이름이 많아 그림보다 길면 위로 넘쳐 제목을 덮지 않게 위에서부터 놓는다 */
		align-self: safe center;
	}

	.legend li {
		display: flex;
		align-items: center;
		column-gap: var(--spacing-2);
		font-size: var(--chart-legend-font-size);
		font-weight: var(--chart-legend-font-weight);
		line-height: var(--leading-snug);
		word-break: keep-all;
		overflow-wrap: anywhere;
		color: var(--chart-legend-color);
	}

	/* 강조는 막대와 선의 색이 이미 말한다. 이름은 굵게 하지 않고 축 이름만큼만 올린다 */
	.legend li.focused {
		font-weight: var(--chart-label-font-weight);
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
	 * 눈금 칸의 너비는 가장 긴 눈금 글을 따른다. 세운 세로축 이름은 눈금과 한 칸에 묶는다. 그래서 이름의 방향이 바뀌어도 그림은 늘 두 칸이고,
	 * 편집기에서 고친 칸의 비율(adjust 의 cols)이 그대로 맞는다
	 */
	.figure {
		display: grid;
		grid-area: figure;
		grid-template-columns: auto minmax(0, 1fr);
		grid-template-rows: minmax(0, 1fr) auto;
		column-gap: var(--gap-sm);
		row-gap: var(--spacing-3);
		min-height: 0;
		font-variant-numeric: var(--chart-font-variant-numeric);
	}

	.scale {
		display: grid;
		grid-area: 1 / 1;
		grid-template-rows: minmax(0, 1fr);
		grid-template-columns: auto minmax(0, 1fr);
		column-gap: var(--gap-sm);
		min-height: 0;
	}

	.scale > .tick {
		grid-column: 2;
	}

	.tick {
		position: relative;
		grid-area: 1 / 1;
		align-self: start;
		justify-self: end;
		font-size: var(--chart-tick-font-size);
		font-weight: var(--chart-tick-font-weight);
		line-height: var(--leading-snug);
		white-space: nowrap;
		color: var(--chart-tick-color);
		transform: translateY(-50%);
	}

	/* 가장 높은 막대와 점 위에도 값 글이 들 자리. 음수 막대와 바닥에 닿은 골의 값은 범주 글 위에 놓인다 */
	.figure.valued {
		--scene-value: calc(max(var(--chart-value-font-size), var(--chart-value-strong-font-size)) + 12px);
		padding-top: var(--scene-value);
	}

	.figure.valued.sunken {
		row-gap: var(--scene-value);
	}

	.axis-name {
		grid-area: name;
		margin: 0;
		font-size: var(--chart-label-font-size);
		font-weight: var(--chart-label-font-weight);
		line-height: var(--leading-snug);
		word-break: keep-all;
		overflow-wrap: anywhere;
		color: var(--chart-label-color);
	}

	.axis-name.across {
		grid-area: 3 / 2;
		justify-self: center;
	}

	/* 아래에서 위로 읽히게 세운다. 그림보다 긴 이름을 세우기로 고르면 그림의 높이 안에서 줄을 바꾼다 */
	.axis-name.upright {
		grid-area: 1 / 1;
		align-self: center;
		max-height: 100%;
		text-align: center;
		writing-mode: vertical-rl;
		text-orientation: sideways;
		transform: rotate(180deg);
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
		font-weight: var(--chart-label-font-weight);
		line-height: var(--leading-snug);
		text-align: center;
		/* 어절 사이에서 줄을 바꾸고, 범주 칸보다 긴 어절만 칸 안에서 끊어 이웃 범주 글과 겹치지 않게 한다 */
		word-break: keep-all;
		overflow-wrap: anywhere;
		color: var(--chart-label-color);
		transform: translateX(-50%);
	}

	/* 막대 아래의 범주는 견주는 것의 이름이고, 선 아래의 범주는 가로축의 눈금이다 */
	.category.scaled {
		font-size: var(--chart-tick-font-size);
		font-weight: var(--chart-tick-font-weight);
		color: var(--chart-tick-color);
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

	/* 넓은 막대의 색은 테마가 따로 정할 수 있어, 색을 섞지 않고 흐리게 한다 */
	.bar.faded,
	.faded > .swatch {
		opacity: 0.3;
	}

	/* 겹쳐 그리는 선과 점은 흐리게 하면 겹친 자리가 짙어진다. 색을 바탕에 섞는다 */
	.segment.faded,
	.point.faded {
		--scene-line: color-mix(in srgb, var(--scene-series) 30%, var(--color-slide-bg));
	}

	.segment {
		stroke: var(--scene-line, var(--scene-series));
		stroke-width: var(--scene-line-width);
		stroke-linecap: round;
	}

	.point {
		fill: var(--scene-line, var(--scene-series));
		stroke: var(--color-slide-bg);
		stroke-width: var(--scene-point-ring);
	}

	/* 값 글은 선 위에 놓여도 읽히게 바탕색 테두리를 두른다 */
	.value {
		--scene-value-size: var(--chart-value-font-size);
		fill: var(--chart-value-color);
		stroke: var(--color-slide-bg);
		stroke-width: 4px;
		stroke-linejoin: round;
		paint-order: stroke;
		font-size: var(--scene-value-size);
		font-weight: var(--chart-value-font-weight);
		text-anchor: middle;
	}

	.value.above {
		transform: translateY(-9px);
	}

	/* 글의 밑줄에서 숫자의 위 끝까지는 글자 크기의 0.72 다 */
	.value.below {
		transform: translateY(calc(var(--scene-value-size) * 0.72 + 9px));
	}

	.value.focused {
		--scene-value-size: var(--chart-value-strong-font-size);
		font-weight: var(--chart-value-strong-font-weight);
		fill: var(--chart-value-strong-color);
	}

	.value.small {
		--scene-value-size: var(--chart-legend-font-size);
	}

	.value.faded {
		fill: var(--color-text-muted);
	}
</style>
