<!--
	캔버스 아래의 줄. 위에는 멈춤점 손잡이 줄과 진행도 막대, 아래에는 앞·뒤 정지 자리 단추와 「정지 자리 n / 전체」, 멈춤점 더하기다.
	진행도 막대는 고른 구간의 range 를 한 줄로 편 것이고 손잡이는 하나다. 멈춤점 자리는 막대 위에 표시로만 보이고,
	멈춤점을 고치는 손잡이는 막대 위의 줄에 따로 있다(허브 화면 계획 6.3절). 고른 것의 색은 --selected 다.
	막대는 둥근 궤도이고 손잡이는 색 테두리를 두른 흰 원이다.
-->
<script lang="ts">
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { cn } from '$hub-ui/cn.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Slider } from '$hub-ui/ui/slider/index.ts';
	import type { SegmentView } from './editor-view.ts';
	import { FOCUS } from './surface.ts';

	let {
		segment,
		stop,
		total,
		onselect
	}: {
		segment: SegmentView;
		/** 고른 정지 자리(0부터) */
		stop: number;
		/** 덱의 정지 자리 수 */
		total: number;
		onselect: (stop: number) => void;
	} = $props();

	const start = $derived(segment.range[0]);
	const end = $derived(segment.range[1] > segment.range[0] ? segment.range[1] : segment.range[0] + 1);
	const at = $derived(segment.stops.find((item) => item.index === stop)?.progress ?? start);
	// 도착 화면(구간의 첫 정지 자리) 뒤의 정지 자리가 멈춤점이다
	const beats = $derived(segment.stops.slice(1));
	const place = (progress: number): string => `${((progress - start) / (end - start)) * 100}%`;

	// 막대를 끌어 훑는 값. 정지 자리를 바꾸면 그 자리의 진행도로 돌아온다
	let scrub = $state<number | null>(null);
	$effect(() => {
		void stop;
		scrub = null;
	});
	const progress = $derived(scrub ?? at);

	// 궤도는 옅은 면, 채움은 고른 것의 색, 손잡이는 그 색 테두리를 두른 원이다
	const TRACK =
		'**:data-[slot=slider-track]:h-1.5! **:data-[slot=slider-track]:rounded-full **:data-[slot=slider-track]:bg-accent **:data-[slot=slider-range]:bg-selected **:data-[slot=slider-thumb]:rounded-full **:data-[slot=slider-thumb]:border-2 **:data-[slot=slider-thumb]:border-selected';
</script>

<!-- 단추 줄의 양 끝은 캔버스 둘레의 양 끝과 같은 선에 선다. 막대는 손잡이의 반지름만큼 안으로 들인다 -->
<div class="flex shrink-0 flex-col gap-2 bg-background pt-2.5 pb-pane">
	<div class="relative mx-2">
		<ul class="relative h-4" aria-label="멈춤점">
			{#each beats as beat, order (beat.index)}
				<li class="absolute top-1/2 -translate-x-1/2 -translate-y-1/2" style:left={place(beat.progress)}>
					<button
						type="button"
						aria-label="멈춤점 {order + 1}, 진행도 {beat.progress}"
						class={cn('block size-2.5 rotate-45 rounded-xs border border-selected', FOCUS, beat.index === stop ? 'bg-selected' : 'bg-background')}
					></button>
				</li>
			{/each}
		</ul>
		<div class="relative flex h-4 items-center">
			<!-- 표시는 막대보다 먼저 둔다. 손잡이가 표시 위에 그려진다 -->
			{#each beats as beat (beat.index)}
				<span
					class="pointer-events-none absolute top-1/2 h-3 w-px -translate-x-1/2 -translate-y-1/2 bg-foreground/35"
					style:left={place(beat.progress)}
				></span>
			{/each}
			<Slider
				type="single"
				value={progress}
				onValueChange={(value: number) => (scrub = value)}
				min={start}
				max={end}
				step={0.001}
				thumbPositioning="exact"
				aria-label="진행도"
				class={TRACK}
			/>
		</div>
	</div>
	<div class="flex min-w-0 items-center gap-2">
		<!-- design-lint: arrow-only — 앞 정지 자리로 옮기는 조작부다 -->
		<Button variant="outline" size="icon" aria-label="앞 정지 자리로" disabled={stop <= 0} onclick={() => onselect(stop - 1)}>
			<ChevronLeftIcon />
		</Button>
		<!-- design-lint: arrow-only — 뒤 정지 자리로 옮기는 조작부다 -->
		<Button variant="outline" size="icon" aria-label="뒤 정지 자리로" disabled={stop >= total - 1} onclick={() => onselect(stop + 1)}>
			<ChevronRightIcon />
		</Button>
		<p class="shrink-0 pl-1 font-medium tabular-nums">정지 자리 {stop + 1} / {total}</p>
		<p class="min-w-0 truncate text-xs text-muted-foreground tabular-nums">진행도 {progress.toFixed(2)}</p>
		<Button variant="outline" class="ml-auto">
			<PlusIcon data-icon="inline-start" />
			멈춤점 더하기
		</Button>
	</div>
</div>
