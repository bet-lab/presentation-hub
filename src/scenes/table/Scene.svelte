<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	import { CELL, gridOf, numericColumns, sizeOf } from './grid.ts';

	let { props, canvas }: SceneInput = $props();

	const title = $derived(typeof props.title === 'string' ? props.title : '');
	const caption = $derived(typeof props.caption === 'string' ? props.caption : '');
	const columns = $derived(Array.isArray(props.columns) ? props.columns : []);
	const rows = $derived(Array.isArray(props.rows) ? props.rows : []);
	const grid = $derived(gridOf(columns, rows));
	const numeric = $derived(numericColumns(grid));
	const size = $derived(sizeOf(grid));
	/** 1부터 센 차례를 0부터 센 자리로. 0 이나 표 밖의 수는 아무 자리도 아니다 */
	const placeOf = (value: unknown): number => (typeof value === 'number' ? Math.round(value) - 1 : -1);
	const focusRow = $derived(placeOf(props.focusRow));
	const focusColumn = $derived(placeOf(props.focusColumn));
</script>

<!--
	논리 캔버스 px 로 그린다. 제목은 제목 자리에, 표는 제목 아래에 남은 자리의 세로 가운데에 바깥 여백의 너비를 채워 놓는다. 글자는 표의 어림 크기가
	남은 자리에 드는 만큼 커지되 테마의 가장 작은 글자와 중간 글자 사이에 머문다. 칸이 적은 표는 너비를 다 채우지 않는다. 수만 있는
	열은 오른쪽에 맞춘다. 강조한 행과 열은 옅은 강조색 바탕과 굵은 글자로 구별한다. 진행도와 무관한 낱장이라 data-progress-part 를 달지 않는다
-->
<section class="table" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h2 data-object-from={title.trim() ? '/title' : undefined}>{title}</h2>
	<div class="room">
		<figure
			style:--scene-fit-width={size.width}
			style:--scene-fit-height={size.height}
			style:--scene-line={CELL.line}
			style:--scene-side={CELL.side}
			style:--scene-block={CELL.block}
		>
			{#if grid.columns.length > 0}
				<table>
					<thead>
						<tr>
							{#each grid.columns as name, i (i)}
								<th
									scope="col"
									class:number={numeric[i]}
									class:unbroken={size.unbroken[i]}
									class:focus={i === focusColumn}
									data-object={name ? '열 이름' : undefined}
									data-object-id={name ? i + 1 : undefined}
									data-object-from={typeof columns[i] === 'string' ? `/columns/${i}` : undefined}
									data-object-열={name || undefined}
								>{name}</th>
							{/each}
						</tr>
					</thead>
					<tbody>
						{#each grid.rows as row, j (j)}
							{const original = $derived(rows[j])}
							<tr class:focus={j === focusRow}>
								{#each row as cell, i (i)}
									<td
										class:number={numeric[i]}
										class:unbroken={size.unbroken[i]}
										class:focus={i === focusColumn}
										data-object={cell ? '표 셀' : undefined}
										data-object-id={cell ? `${j + 1}-${i + 1}` : undefined}
										data-object-from={Array.isArray(original) && typeof original[i] === 'string' ? `/rows/${j}/${i}` : undefined}
										data-object-행={cell && row[0] ? row[0] : undefined}
										data-object-열={cell && grid.columns[i] ? grid.columns[i] : undefined}
									>{cell}</td>
								{/each}
							</tr>
						{/each}
					</tbody>
				</table>
			{/if}
			{#if caption !== ''}
				<figcaption data-object-from={caption.trim() ? '/caption' : undefined}>{caption}</figcaption>
			{/if}
		</figure>
	</div>
</section>

<style>
	.table {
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

	.room {
		container-type: size;
		display: grid;
		align-content: safe center;
		min-height: 0;
	}

	/* 설명 한 줄과 그 위 간격, 행마다의 1px 선을 뺀 높이에 표를 맞춘다 */
	figure {
		--scene-caption: calc(var(--font-body-small) * var(--leading-normal) + var(--gap-sm) + 16px);
		--scene-size: clamp(
			var(--font-size-xs),
			min(100cqw / var(--scene-fit-width), (100cqh - var(--scene-caption)) / var(--scene-fit-height)),
			var(--font-size-md)
		);
		display: grid;
		justify-items: var(--layout-title-align);
		margin: 0;
	}

	table {
		width: clamp(50%, var(--scene-fit-width) * var(--scene-size) * 2, 100%);
		border-collapse: collapse;
		font-size: var(--scene-size);
		line-height: var(--scene-line);
		color: var(--color-text-primary);
	}

	th,
	td {
		padding: calc(var(--scene-size) * var(--scene-block)) calc(var(--scene-size) * var(--scene-side));
		border-bottom: 1px solid var(--color-border);
		text-align: start;
		vertical-align: baseline;
		word-break: keep-all;
		overflow-wrap: anywhere;
	}

	.unbroken {
		white-space: nowrap;
	}

	th {
		border-bottom-color: var(--color-text-secondary);
		font-weight: var(--font-weight-semibold);
		vertical-align: bottom;
		color: var(--color-text-secondary);
	}

	.number {
		font-variant-numeric: tabular-nums;
		text-align: end;
	}

	tr.focus,
	td.focus,
	th.focus {
		background: color-mix(in srgb, var(--color-accent) 12%, var(--color-slide-bg));
		font-weight: var(--font-weight-semibold);
		color: var(--color-text-primary);
	}

	figcaption {
		margin-top: var(--gap-sm);
		font-size: var(--font-body-small);
		line-height: var(--leading-normal);
		text-align: var(--layout-title-align);
		word-break: keep-all;
		text-wrap: pretty;
		color: var(--color-text-secondary);
	}
</style>
