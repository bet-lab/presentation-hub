<!-- 크게 본 그림 위에 여백·제목 기준선·단의 안내선과 고른 요소의 둘레를 얹는다. 그림 밖의 층이라 발표와 내보낸 파일에는 없다. -->
<script lang="ts">
	import { elementUnder, px } from './theme-inspect.client.ts';
	import type { ThemeInspection } from './theme-inspect.svelte.ts';

	let { inspection, frame, of, stop, canvas }: {
		inspection: ThemeInspection; frame: HTMLIFrameElement;
		/** 이 그림을 가리는 글 */
		of: string; stop: number; canvas: { w: number; h: number };
	} = $props();
	$effect(() => inspection.connect(of, { frame, stop, canvas }));

	const seen = $derived(inspection.of(of));
	const picked = $derived(seen?.picked && 'at' in seen.picked ? seen.picked : null);
	let under = $state(-1);
	const hovered = $derived(under >= 0 && under !== picked?.at ? seen?.elements[under] : undefined);
	const left = (x: number) => x / canvas.w * 100 + '%';
	const top = (y: number) => y / canvas.h * 100 + '%';

	function pointOf(event: MouseEvent & { currentTarget: HTMLElement }) {
		const area = event.currentTarget.getBoundingClientRect();
		return { x: (event.clientX - area.left) / area.width * canvas.w, y: (event.clientY - area.top) / area.height * canvas.h };
	}

	const lines = $derived.by(() => {
		if (!seen) return [];
		const { margins, title, columns } = seen.guides;
		const { w, h } = canvas;
		const line = (kind: string, x1: number, y1: number, x2: number, y2: number) => ({ kind, x1, y1, x2, y2 });
		return [
			...(margins ? [
				line('top', 0, margins.top.drawn, w, margins.top.drawn), line('bottom', 0, h - margins.bottom.drawn, w, h - margins.bottom.drawn),
				line('left', margins.left.drawn, 0, margins.left.drawn, h), line('right', w - margins.right.drawn, 0, w - margins.right.drawn, h)
			] : []),
			...(columns?.tracks.flatMap(({ x, w: wide }) => [x, x + wide].map((at) => line('column', at, columns.box.y, at, columns.box.y + columns.box.h))) ?? []),
			...(title?.baselines.map((y) => line('baseline', title.box.x, y, title.box.x + title.box.w, y)) ?? [])
		];
	});
	/** 여백의 값은 내용이 없는 그 여백 안에 적는다. 글이 들어가지 않는 좁은 여백의 값은 옆의 표에만 있다 */
	const labels = $derived.by(() => {
		const margins = seen?.guides.margins;
		if (!margins) return [];
		const { w, h } = canvas;
		return [
			{ id: 'top', x: w / 2, y: margins.top.drawn / 2, room: margins.top.drawn >= 36, text: px(margins.top.drawn) },
			{ id: 'bottom', x: w / 2, y: h - margins.bottom.drawn / 2, room: margins.bottom.drawn >= 36, text: px(margins.bottom.drawn) },
			{ id: 'left', x: margins.left.drawn / 2, y: h / 2, room: margins.left.drawn >= 72, text: px(margins.left.drawn) },
			{ id: 'right', x: w - margins.right.drawn / 2, y: h / 2, room: margins.right.drawn >= 72, text: px(margins.right.drawn) }
		].filter(({ room }) => room);
	});
</script>

<div class="@container absolute inset-0 z-2" data-inspect-layer={seen ? 'ready' : 'pending'}>
	<!-- 키보드로는 표의 ‘요소’ 고르개에서 고른다. -->
	<button type="button" tabindex="-1" aria-label="그림에서 요소 고르기" class="absolute inset-0 cursor-crosshair"
		onclick={(event) => inspection.pick(pointOf(event))}
		onpointermove={(event) => { if (event.pointerType === 'mouse' && seen) under = elementUnder(seen.elements, pointOf(event)); }}
		onpointerleave={() => { under = -1; }}></button>
	<svg class="pointer-events-none absolute inset-0 size-full" viewBox="0 0 {canvas.w} {canvas.h}" preserveAspectRatio="none" aria-hidden="true">
		{#each lines as { kind, ...at }, i (i)}
			<!-- 제목 기준선은 글자 위를 지나므로 밝은 둘레를 두지 않는다 -->
			{#if kind !== 'baseline'}<line {...at} class="halo" />{/if}<line {...at} data-guide={kind} />
		{/each}
	</svg>
	{#each labels as { id, x, y, text } (id)}
		<span class="value @max-2xl:hidden" aria-hidden="true" data-guide-value={id} style:left={left(x)} style:top={top(y)}>{text}</span>
	{/each}
	{#each [hovered, picked] as target, i (i)}
		{#if target}
			<div class={['pointer-events-none absolute outline-selected', i ? 'outline-2 outline-offset-1' : 'outline-1']} aria-hidden="true"
				data-inspect-box={i ? 'picked' : 'hovered'}
				style:left={left(target.box.x)} style:top={top(target.box.y)} style:width={left(target.box.w)} style:height={top(target.box.h)}></div>
		{/if}
	{/each}
</div>

<style>
	line { stroke: var(--selected); stroke-width: 1px; vector-effect: non-scaling-stroke; }
	line[data-guide='baseline'] { stroke-dasharray: 5 3; }
	line[data-guide='column'] { stroke-dasharray: 2 3; }
	/* 어두운 그림에서도 선이 읽히게 둘레를 밝힌다 */
	line.halo { stroke: var(--background); stroke-width: 3px; opacity: 0.55; }
	.value {
		position: absolute; translate: -50% -50%; padding: 0 0.25rem; pointer-events: none; white-space: nowrap;
		background: var(--selected); color: var(--selected-foreground); font-size: var(--text-2xs); font-variant-numeric: tabular-nums;
	}
</style>
