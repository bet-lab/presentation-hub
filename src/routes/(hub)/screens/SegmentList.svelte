<!--
	편집기의 구간 목록. 구간마다 차례 번호, 장면 이름, 정지 자리의 썸네일을 보이고, 구간 사이에 들어오는 전환의 칸을 둔다.
	구간과 전환의 칸은 칸의 끝에서 끝까지 가는 줄이고 1px 선으로 갈린다. 고른 구간은 회색 칠로, 고른 정지 자리는
	지금 위치의 색(--selected) 테두리와 번호로 표시한다. 썸네일의 폭은 theme.css 의 --spacing-thumb 다.
-->
<script lang="ts">
	import BlendIcon from '@lucide/svelte/icons/blend';
	import GripVerticalIcon from '@lucide/svelte/icons/grip-vertical';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { cn } from '$hub-ui/cn.ts';
	import { ScrollArea } from '$hub-ui/ui/scroll-area/index.ts';
	import { thumbOf } from './deck-list.ts';
	import type { EditorView } from './editor-view.ts';

	let {
		view,
		stop,
		onselect
	}: {
		view: EditorView;
		/** 고른 정지 자리(0부터) */
		stop: number;
		onselect: (stop: number) => void;
	} = $props();

	const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-ring';
	// 손잡이와 차례 번호가 서는 왼쪽 단. 전환의 칸도 같은 단을 비워 이름의 세로줄을 맞춘다
	const GUTTER = 'flex w-9 shrink-0 items-center gap-1';
</script>

<div class="flex h-full min-h-0 flex-col">
	<div class="flex h-row shrink-0 items-center gap-2 border-b bg-muted px-pane">
		<h2 class="font-semibold">구간</h2>
		<span class="text-3xs font-medium text-muted-foreground tabular-nums">{view.segments.length}</span>
	</div>
	<ScrollArea class="min-h-0 flex-1">
		<ol class="flex flex-col">
			{#each view.segments as segment (segment.id)}
				{@const chosen = segment.stops.some((item) => item.index === stop)}
				<li class="flex flex-col border-b">
					{#if segment.enter !== null}
						<button
							type="button"
							aria-label="구간 {segment.index + 1}의 전환, {segment.enter.label}"
							class={cn(
								'flex h-6 w-full items-center gap-2 border-b px-pane text-2xs text-muted-foreground hover:bg-muted hover:text-foreground',
								FOCUS,
								'focus-visible:ring-inset'
							)}
						>
							<span class="{GUTTER} justify-end">
								<BlendIcon class="size-3" aria-hidden="true" />
							</span>
							<span class="truncate">{segment.enter.label}</span>
						</button>
					{/if}
					<div class={cn('flex gap-2 px-pane py-2', chosen && 'bg-accent text-accent-foreground')} aria-current={chosen ? 'true' : undefined}>
						<div class="{GUTTER} h-5">
							<button
								type="button"
								aria-label="구간 {segment.index + 1} 옮기기"
								class={cn('cursor-grab rounded-xs text-muted-foreground hover:text-foreground', FOCUS)}
							>
								<GripVerticalIcon class="size-3.5" aria-hidden="true" />
							</button>
							<span
								class={cn(
									'flex-1 text-right text-2xs tabular-nums',
									chosen ? 'font-semibold text-foreground' : 'font-medium text-muted-foreground'
								)}
							>
								{segment.index + 1}
							</span>
						</div>
						<div class="flex min-w-0 flex-1 flex-col gap-1.5">
							<p class="flex h-5 min-w-0 items-center gap-1.5">
								{#if segment.scene.found}
									<span class={cn('truncate', chosen ? 'font-semibold' : 'font-medium')} title={segment.scene.name}>{segment.scene.name}</span>
								{:else}
									<TriangleAlertIcon class="size-3.5 shrink-0 text-warning" aria-hidden="true" />
									<span class="truncate font-mono text-2xs" title="없는 장면입니다">{segment.scene.id}</span>
								{/if}
							</p>
							<ul class="flex flex-wrap gap-1.5">
								{#each segment.stops as item (item.index)}
									{@const current = item.index === stop}
									<li>
										<button
											type="button"
											aria-label="정지 자리 {item.index + 1}"
											aria-pressed={current}
											onclick={() => onselect(item.index)}
											class={cn(
												'relative block w-thumb overflow-hidden bg-background outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
												current ? 'ring-2 ring-selected ring-offset-1 ring-offset-accent' : 'ring-1 ring-stage-line hover:ring-input'
											)}
											style:aspect-ratio="{view.deck.canvas.w} / {view.deck.canvas.h}"
										>
											<img src={thumbOf(view.deck.id, item.index)} alt="" loading="lazy" class="size-full object-cover" />
											<span
												class={cn(
													'absolute right-0 bottom-0 min-w-4 px-1 text-center text-3xs font-semibold tabular-nums',
													current ? 'bg-selected text-selected-foreground' : 'bg-secondary text-secondary-foreground'
												)}
											>
												{item.index + 1}
											</span>
										</button>
									</li>
								{/each}
							</ul>
						</div>
					</div>
				</li>
			{/each}
		</ol>
	</ScrollArea>
</div>
