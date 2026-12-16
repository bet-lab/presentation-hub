<!--
	캔버스 아래의 줄. 위에는 멈춤점 손잡이 줄과 진행도 막대, 아래에는 앞·뒤 정지 자리 단추와 「정지 자리 n / 전체」, 멈춤점 더하기다.
	진행도 막대는 고른 구간의 range 를 한 줄로 편 것이고 손잡이는 하나다. 멈춤점 자리는 막대 위에 표시로만 보이고,
	멈춤점을 고치는 손잡이는 막대 위의 줄에 따로 있다(허브 화면 계획 6.3절). 고른 것의 색은 --selected 다.
	막대의 손잡이는 재생 머리로 그린다: 막대를 가로지르는 곧은 세로선과 그 위의 작은 깃이다. 지나온 쪽은 같은 색으로 채운다.
-->
<script lang="ts">
	import ChevronLeftIcon from '@lucide/svelte/icons/chevron-left';
	import ChevronRightIcon from '@lucide/svelte/icons/chevron-right';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import { cn } from '$hub-ui/cn.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Slider } from '$hub-ui/ui/slider/index.ts';
	import type { SegmentView } from './editor-view.ts';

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
</script>

<div class="flex shrink-0 flex-col gap-2 border-t px-5 pt-2 pb-3">
	<div class="relative">
		<ul class="relative h-3.5" aria-label="멈춤점">
			{#each beats as beat, order (beat.index)}
				<li class="absolute top-1/2 -translate-x-1/2 -translate-y-1/2" style:left={place(beat.progress)}>
					<button
						type="button"
						aria-label="멈춤점 {order + 1}, 진행도 {beat.progress}"
						class={cn('block size-2.5 rotate-45 border border-foreground', beat.index === stop ? 'bg-foreground' : 'bg-background')}
					></button>
				</li>
			{/each}
		</ul>
		<!-- 재생 머리는 세로선과 그 위의 꼬리표다. 세로선은 슬라이더의 손잡이이고, 꼬리표는 같은 자리에 따로 그린다 -->
		<div class="relative flex h-5 items-center">
			<!-- 표시는 막대보다 먼저 둔다. 재생 머리가 표시 위에 그려진다 -->
			{#each beats as beat (beat.index)}
				<span
					class="pointer-events-none absolute top-1/2 h-2.5 w-px -translate-x-1/2 -translate-y-1/2 bg-foreground/60"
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
				class="**:data-[slot=slider-range]:bg-selected **:data-[slot=slider-thumb]:h-5 **:data-[slot=slider-thumb]:w-0.5 **:data-[slot=slider-thumb]:border-0 **:data-[slot=slider-thumb]:bg-selected **:data-[slot=slider-track]:bg-input"
			/>
			<span class="pointer-events-none absolute top-0 h-1.5 w-2.5 -translate-x-1/2 bg-selected" style:left={place(progress)}></span>
		</div>
	</div>
	<div class="flex min-w-0 items-center gap-1.5">
		<!-- design-lint: arrow-only — 앞 정지 자리로 옮기는 조작부다 -->
		<Button variant="outline" size="icon-sm" aria-label="앞 정지 자리로" class="border-input" disabled={stop <= 0} onclick={() => onselect(stop - 1)}>
			<ChevronLeftIcon />
		</Button>
		<!-- design-lint: arrow-only — 뒤 정지 자리로 옮기는 조작부다 -->
		<Button variant="outline" size="icon-sm" aria-label="뒤 정지 자리로" class="border-input" disabled={stop >= total - 1} onclick={() => onselect(stop + 1)}>
			<ChevronRightIcon />
		</Button>
		<p class="shrink-0 pl-1.5 font-medium tabular-nums">정지 자리 {stop + 1} / {total}</p>
		<p class="min-w-0 truncate pl-1 text-xs text-muted-foreground">진행도 <span class="font-mono tabular-nums">{progress.toFixed(2)}</span></p>
		<Button variant="outline" size="sm" class="ml-auto border-input">
			<PlusIcon data-icon="inline-start" />
			멈춤점 더하기
		</Button>
	</div>
</div>
