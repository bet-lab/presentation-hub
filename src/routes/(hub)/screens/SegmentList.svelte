<!--
	편집기의 구간 목록. 구간마다 차례 번호, 장면 이름, 정지 자리의 썸네일을 보이고, 구간 사이에 들어오는 전환의 칸을 둔다.
	고른 구간은 옅은 색 면과 색 있는 번호로, 고른 정지 자리는 썸네일 둘레의 색 테두리와 색 있는 번호로 표시한다.
	전환의 칸은 장면 이름·썸네일과 같은 왼쪽 선에 서는 작은 알약이다.
	썸네일의 폭은 theme.css 의 --spacing-thumb 다.
-->
<script lang="ts">
	import BlendIcon from '@lucide/svelte/icons/blend';
	import GripVerticalIcon from '@lucide/svelte/icons/grip-vertical';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { cn } from '$hub-ui/cn.ts';
	import { ScrollArea } from '$hub-ui/ui/scroll-area/index.ts';
	import { thumbOf } from './deck-list.ts';
	import type { EditorView } from './editor-view.ts';
	import { FOCUS } from './surface.ts';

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
</script>

<div class="flex h-full min-h-0 flex-col">
	<div class="flex h-row shrink-0 items-center gap-2 px-pane">
		<h2 class="text-lg font-semibold">구간</h2>
		<span class="text-xs text-muted-foreground tabular-nums">{view.segments.length}</span>
	</div>
	<ScrollArea class="min-h-0 flex-1">
		<ol class="flex flex-col pr-pane pb-2 pl-2">
			{#each view.segments as segment (segment.id)}
				{@const chosen = segment.stops.some((item) => item.index === stop)}
				<li class="flex flex-col">
					{#if segment.enter !== null}
						<button
							type="button"
							aria-label="구간 {segment.index + 1}의 전환, {segment.enter.label}"
							class={cn(
								'my-1 ml-13 flex h-6 items-center gap-1.5 self-start rounded-full bg-muted px-2.5 text-xs text-muted-foreground hover:bg-accent hover:text-foreground',
								FOCUS
							)}
						>
							<BlendIcon class="size-3.5 shrink-0" aria-hidden="true" />
							<span class="truncate">{segment.enter.label}</span>
						</button>
					{/if}
					<div class={cn('flex gap-1.5 rounded-xl p-2', chosen && 'bg-selected-tint')} aria-current={chosen ? 'true' : undefined}>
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
									'flex size-5 items-center justify-center rounded-full text-2xs font-semibold tabular-nums',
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
							<ul class="flex flex-wrap gap-2">
								{#each segment.stops as item (item.index)}
									{@const current = item.index === stop}
									<li>
										<button
											type="button"
											aria-label="정지 자리 {item.index + 1}"
											aria-pressed={current}
											onclick={() => onselect(item.index)}
											class={cn(
												'relative block w-thumb overflow-hidden rounded-md bg-muted',
												current ? 'ring-2 ring-selected ring-offset-2 ring-offset-selected-tint' : 'shadow-xs ring-1 ring-foreground/10',
												FOCUS,
												current && 'focus-visible:outline-offset-4'
											)}
											style:aspect-ratio="{view.deck.canvas.w} / {view.deck.canvas.h}"
										>
											<img src={thumbOf(view.deck.id, item.index)} alt="" loading="lazy" class="size-full object-cover" />
											<span
												class={cn(
													'absolute right-1 bottom-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-2xs font-semibold tabular-nums',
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
