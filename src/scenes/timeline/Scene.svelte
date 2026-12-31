<script lang="ts">
	import type { SceneInput } from '@presentation-hub/scene-kit';
	import { arrivedAt, grownAt, reachedAt, ringsAt, trackOf } from './track.ts';

	let { props, progress, time, canvas }: SceneInput = $props();

	const textOf = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
	const field = (item: unknown, key: string): string =>
		typeof item === 'object' && item !== null ? textOf(Reflect.get(item, key)) : '';

	const title = $derived(textOf(props.title));
	const now = $derived(textOf(props.now));
	const items = $derived(
		Array.isArray(props.items)
			? props.items.map((item) => ({
					done: field(item, 'kind') === 'done',
					date: field(item, 'date'),
					name: field(item, 'name'),
					text: field(item, 'text')
				}))
			: []
	);
	// 지난 일의 마지막 항목까지의 수. 지금은 그 뒤에 선다
	const passed = $derived(items.findLastIndex((item) => item.done) + 1);
	const track = $derived(trackOf(items.length, passed));
	const grown = $derived(grownAt(progress));
	const arrived = $derived(arrivedAt(progress));
	const head = $derived(track.now * grown);
	const rings = $derived(ringsAt(time));
	/** 항목이 위에 놓이는지. 첫 항목이 위이고 하나씩 번갈아 놓인다 */
	const above = (i: number): boolean => i % 2 === 0;
</script>

<!--
	논리 캔버스 px 로 그린다. 제목 아래의 남은 높이 가운데에 선을 두고 항목을 위아래로 번갈아 놓는다. 글은 저마다 점에서 시작해 이웃 두
	칸까지 쓴다. 바로 옆 항목은 선의 반대쪽에 있으므로 글이 서로 닿지 않는다. 모든 항목은 처음에 아직 오지 않은 일의 모습(빈 점, 점선,
	흐린 글)으로 놓인다. 진행도가 오르면 선이 왼쪽 끝에서 지금까지 자라고, 선이 지나간 항목이 지난 일의 모습으로 바뀐다. 고리는 장면
	시각으로 퍼지므로 data-progress-part 를 달지 않는다
-->
<section class="timeline" style:width="{canvas.width}px" style:height="{canvas.height}px">
	<h2 data-object-from={title ? '/title' : undefined}>{title}</h2>
	<div
		class="stage"
		class:dense={items.length > 5}
		style:--scene-width="calc({canvas.width}px - var(--layout-margin-left) - var(--layout-margin-right))"
		style:--scene-span={track.span}
		style:--scene-now={track.now}
		style:--scene-head={head}
	>
		<div class="ahead"></div>
		<div class="past" data-progress-part="line"></div>
		<ol>
			{#each items as item, i (i)}
				{const context = $derived({ 'data-object-날짜': item.date || undefined, 'data-object-이름': item.name || undefined })}
				{#if i === passed}{@render marker()}{/if}
				<li
					class="item"
					class:above={above(i)}
					style:--scene-at={track.at[i]}
					style:--scene-lit={item.done ? reachedAt(head, track.at[i] ?? 0) : 0}
				>
					<span class="stem" data-progress-part="stem-{i + 1}"></span>
					<span
						class="dot"
						data-progress-part="dot-{i + 1}"
						data-object="타임라인 항목"
						data-object-id={i + 1}
						data-object-from="/items/{i}"
						{...context}
					></span>
					<div class="entry" data-progress-part="item-{i + 1}">
						<p
							class="date"
							data-object={item.date ? '항목 날짜' : undefined}
							data-object-id={item.date ? i + 1 : undefined}
							data-object-from={item.date ? `/items/${i}/date` : undefined}
							{...context}
						>{item.date}</p>
						<p
							class="name"
							data-object={item.name ? '항목 이름' : undefined}
							data-object-id={item.name ? i + 1 : undefined}
							data-object-from={item.name ? `/items/${i}/name` : undefined}
							{...context}
						>{item.name}</p>
						{#if item.text !== ''}
							<p class="text" data-object="항목 설명" data-object-id={i + 1} data-object-from="/items/{i}/text" {...context}>{item.text}</p>
						{/if}
					</div>
				</li>
			{/each}
			{#if passed === items.length}{@render marker()}{/if}
		</ol>
	</div>
</section>

{#snippet marker()}
	<li class="now" class:above={above(passed)}>
		<svg class="rings" viewBox="-40 -40 80 80" aria-hidden="true">
			{#each rings as spread, i (i)}
				<circle r={10 + 18 * spread} opacity={arrived * 0.7 * (1 - spread)} />
			{/each}
		</svg>
		<span class="core" data-progress-part="now" style:opacity={Math.min(1, progress * 20)}></span>
		<span class="label" data-progress-part="now-label" data-object-from={now ? '/now' : undefined} style:--scene-lit={arrived}>{now}</span>
	</li>
{/snippet}

<style>
	.timeline {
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

	/* --scene-step 은 이웃한 두 점의 간격이다. 끝 항목의 글이 오른쪽 여백에서 끝나게 정한다 */
	.stage {
		--scene-width: 100%;
		--scene-span: 1;
		--scene-now: 0;
		--scene-head: 0;
		--scene-gap: var(--gap-md);
		--scene-step: calc((var(--scene-width) + var(--scene-gap)) / var(--scene-span));
		--scene-line: 4px;
		--scene-thin: 2px;
		--scene-stem: 64px;
		--scene-small: max(20px, var(--font-size-base));
		--scene-name: var(--font-size-lg);
		position: relative;
		min-height: 0;
	}

	.stage.dense {
		--scene-small: max(20px, var(--font-size-sm));
		--scene-name: var(--font-size-base);
	}

	.ahead,
	.past {
		position: absolute;
		top: 50%;
		transform: translateY(-50%);
	}

	/* 앞으로의 선. 점선의 무늬가 자라는 동안 흔들리지 않게 선의 왼쪽 끝에서 센다 */
	.ahead {
		inset-inline: 0;
		height: var(--scene-thin);
		background: repeating-linear-gradient(to right, var(--color-text-muted) 0 6px, transparent 6px 14px);
	}

	.past {
		left: 0;
		width: calc(var(--scene-head) * var(--scene-step));
		height: var(--scene-line);
		background: var(--color-accent);
	}

	ol {
		position: absolute;
		inset: 0;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	.item {
		--scene-at: 0;
		--scene-lit: 0;
		position: absolute;
		top: 0;
		left: calc(var(--scene-at) * var(--scene-step));
		width: min(420px, calc(2 * var(--scene-step) - var(--scene-gap)));
		height: 100%;
	}

	.dot,
	.dot::after {
		box-sizing: border-box;
		border-radius: var(--radius-full);
	}

	.dot {
		position: absolute;
		top: 50%;
		left: -6px;
		width: 14px;
		height: 14px;
		border: var(--scene-thin) solid var(--color-text-muted);
		background: var(--color-slide-bg);
		transform: translateY(-50%);
	}

	.dot::after {
		content: '';
		position: absolute;
		inset: calc(-1 * var(--scene-thin));
		background: var(--color-accent);
		transform: scale(var(--scene-lit));
	}

	.stem {
		position: absolute;
		top: 50%;
		left: 0;
		width: var(--scene-thin);
		height: calc(var(--scene-stem) - var(--spacing-2));
		background: repeating-linear-gradient(to bottom, var(--color-text-muted) 0 4px, transparent 4px 10px);
	}

	.stem::after {
		content: '';
		position: absolute;
		inset: 0;
		background: var(--color-accent);
		transform: scaleY(var(--scene-lit));
		transform-origin: top;
	}

	.above .stem {
		top: auto;
		bottom: 50%;
		background: repeating-linear-gradient(to top, var(--color-text-muted) 0 4px, transparent 4px 10px);
	}

	.above .stem::after {
		transform-origin: bottom;
	}

	.entry {
		position: absolute;
		top: calc(50% + var(--scene-stem));
		left: 0;
		display: flex;
		flex-direction: column;
		width: 100%;
	}

	/* 제목 바로 아래까지 쓴다. 글이 그보다 길면 마지막 글의 상자가 줄어, 제목을 덮는 대신 넘침 검사에 걸린다 */
	.above .entry {
		top: auto;
		bottom: calc(50% + var(--scene-stem));
		max-height: calc(50% - var(--scene-stem) + var(--layout-title-gap));
	}

	/* 보이지 않는 그림자. 색이 바뀔 때 다시 그리는 자리를 글자보다 넓혀, 앞 색의 가장자리 화소가 남지 않게 한다 */
	.entry p {
		flex-shrink: 0;
		margin: 0;
		word-break: keep-all;
		text-wrap: balance;
		text-shadow: 0 0 2px transparent;
	}

	.entry p:last-child {
		flex-shrink: 1;
		min-height: 0;
	}

	.date {
		font-size: var(--scene-small);
		font-weight: var(--font-weight-semibold);
		font-variant-numeric: tabular-nums;
		line-height: var(--leading-snug);
		color: color-mix(in srgb, var(--color-accent) calc(var(--scene-lit) * 100%), var(--color-text-muted));
	}

	.name {
		font-family: var(--font-heading);
		font-size: var(--scene-name);
		font-weight: var(--font-weight-semibold);
		line-height: var(--leading-snug);
		color: color-mix(in srgb, var(--color-text-primary) calc(var(--scene-lit) * 100%), var(--color-text-muted));
	}

	.entry .text {
		margin-top: var(--spacing-1);
		font-size: var(--scene-small);
		line-height: var(--leading-snug);
		color: color-mix(in srgb, var(--color-text-secondary) calc(var(--scene-lit) * 100%), var(--color-text-muted));
	}

	.now {
		position: absolute;
		top: 50%;
		left: calc(var(--scene-head) * var(--scene-step));
	}

	.rings,
	.core {
		position: absolute;
		transform: translate(-50%, -50%);
	}

	.rings {
		width: 80px;
		height: 80px;
		overflow: visible;
	}

	.rings circle {
		fill: none;
		stroke: var(--color-accent);
		stroke-width: var(--scene-thin);
	}

	.core {
		width: 20px;
		height: 20px;
		border-radius: var(--radius-full);
		background: var(--color-accent);
	}

	/* 지금 표시의 가운데에 놓되, 글이 길어도 좌우 여백을 넘지 않게 민다 */
	.label {
		--scene-from: calc(var(--scene-head) * var(--scene-step));
		position: absolute;
		top: var(--spacing-6);
		left: 0;
		font-size: var(--scene-small);
		font-weight: var(--font-weight-semibold);
		line-height: var(--leading-snug);
		white-space: nowrap;
		color: color-mix(in srgb, var(--color-accent) calc(var(--scene-lit) * 100%), transparent);
		transform: translateX(clamp(-1 * var(--scene-from), -50%, var(--scene-width) - var(--scene-from) - 100%));
	}

	.above .label {
		top: auto;
		bottom: var(--spacing-6);
	}
</style>
