<!--
	편집기의 구간 목록. 구간마다 차례 번호, 장면 이름, 정지 자리의 썸네일을 보이고, 구간 사이에 들어오는 전환의 칸을 둔다.
	고른 구간은 바탕으로, 고른 정지 자리는 테두리로 표시한다. 썸네일의 폭은 theme.css 의 --spacing-thumb 다.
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

	const FOCUS = 'outline-none focus-visible:ring-3 focus-visible:ring-ring/50';
</script>

<div class="flex h-full min-h-0 flex-col">
	<div class="flex h-row shrink-0 items-center gap-2 border-b px-pane">
		<h2 class="text-lg font-semibold">구간</h2>
		<span class="text-xs text-muted-foreground tabular-nums">{view.segments.length}</span>
	</div>
	<ScrollArea class="min-h-0 flex-1">
		<ol class="flex flex-col p-2">
			{#each view.segments as segment (segment.id)}
				{@const chosen = segment.stops.some((item) => item.index === stop)}
				<li class="flex flex-col">
					{#if segment.enter !== null}
						<button
							type="button"
							aria-label="구간 {segment.index + 1}의 전환, {segment.enter.label}"
							class={cn('flex h-7 w-full items-center gap-2 rounded-md px-2 text-xs text-muted-foreground hover:bg-muted hover:text-foreground', FOCUS)}
						>
							<span class="h-px flex-1 bg-border"></span>
							<BlendIcon class="size-3.5 shrink-0" aria-hidden="true" />
							<span class="truncate">{segment.enter.label}</span>
							<span class="h-px flex-1 bg-border"></span>
						</button>
					{/if}
					<div class={cn('flex gap-1.5 rounded-lg p-2', chosen && 'bg-accent text-accent-foreground')} aria-current={chosen ? 'true' : undefined}>
						<div class="flex h-5 shrink-0 items-center gap-1">
							<button
								type="button"
								aria-label="구간 {segment.index + 1} 옮기기"
								class={cn('cursor-grab rounded-sm text-muted-foreground hover:text-foreground', FOCUS)}
							>
								<GripVerticalIcon class="size-3.5" aria-hidden="true" />
							</button>
							<span
								class={cn(
									'flex size-5 items-center justify-center rounded-sm text-2xs font-semibold tabular-nums',
									chosen ? 'bg-selected text-selected-foreground' : 'bg-muted text-muted-foreground'
								)}
							>
								{segment.index + 1}
							</span>
						</div>
						<div class="flex min-w-0 flex-1 flex-col gap-2">
							<p class="flex h-5 min-w-0 items-center gap-1.5">
								{#if segment.scene.found}
									<span class={cn('truncate', chosen ? 'font-semibold' : 'font-medium')} title={segment.scene.name}>{segment.scene.name}</span>
								{:else}
									<TriangleAlertIcon class="size-3.5 shrink-0 text-warning" aria-hidden="true" />
									<span class="truncate font-mono text-xs" title="없는 장면입니다">{segment.scene.id}</span>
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
												'relative block w-thumb overflow-hidden rounded-sm bg-muted',
												FOCUS,
												current ? 'ring-2 ring-selected ring-offset-1 ring-offset-accent' : 'ring-1 ring-foreground/15'
											)}
											style:aspect-ratio="{view.deck.canvas.w} / {view.deck.canvas.h}"
										>
											<img src={thumbOf(view.deck.id, item.index)} alt="" loading="lazy" class="size-full object-cover" />
											<span
												class={cn(
													'absolute right-0.5 bottom-0.5 rounded-xs px-1 text-2xs font-medium tabular-nums',
													current ? 'bg-selected text-selected-foreground' : 'bg-background/85 text-foreground'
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
