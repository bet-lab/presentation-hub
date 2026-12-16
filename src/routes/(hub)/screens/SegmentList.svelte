<!--
	편집기의 구간 목록. 구간마다 차례 번호, 장면 이름, 정지 자리의 썸네일을 보이고, 구간 사이에 들어오는 전환의 칸을 둔다.
	이 칸은 우물(--canvas) 위에 선다. 썸네일의 밝은 무대가 숯색 열에서 앞으로 나온다.
	고른 구간은 이름 줄 전체를 강조색으로 칠하고, 고른 정지 자리는 썸네일 안쪽에 강조색 테두리를 두른다.
	썸네일은 칸의 폭을 나눠 채우고, 가장 좁은 폭은 theme.css 의 --spacing-thumb 다.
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
</script>

<div class="flex h-full min-h-0 flex-col">
	<div class="flex h-head shrink-0 items-center gap-2 border-b px-pane">
		<h2 class="text-xs font-semibold">구간</h2>
		<span class="font-mono text-2xs text-muted-foreground tabular-nums">{view.segments.length}</span>
	</div>
	<ScrollArea class="min-h-0 flex-1">
		<ol class="flex flex-col pb-pane">
			{#each view.segments as segment (segment.id)}
				{@const chosen = segment.stops.some((item) => item.index === stop)}
				<li class="flex flex-col">
					{#if segment.enter !== null}
						<button
							type="button"
							aria-label="구간 {segment.index + 1}의 전환, {segment.enter.label}"
							class="flex h-6 w-full items-center gap-1.5 px-pane text-2xs text-muted-foreground hover:bg-muted hover:text-foreground"
						>
							<span class="h-px flex-1 bg-border"></span>
							<BlendIcon class="size-3 shrink-0" aria-hidden="true" />
							<span class="truncate">{segment.enter.label}</span>
							<span class="h-px flex-1 bg-border"></span>
						</button>
					{/if}
					<div aria-current={chosen ? 'true' : undefined}>
						<!-- 고른 줄은 강조색 면이라, 그 안의 초점 테두리는 강조색 대신 그 위의 글 색으로 두른다 -->
						<div class={cn('flex h-row items-center gap-1.5 px-pane', chosen && 'bg-selected text-selected-foreground [--ring:var(--selected-foreground)]')}>
							<button
								type="button"
								aria-label="구간 {segment.index + 1} 옮기기"
								class={cn('-ml-1 cursor-grab', chosen ? 'text-selected-foreground/70 hover:text-selected-foreground' : 'text-muted-foreground hover:text-foreground')}
							>
								<GripVerticalIcon class="size-3.5" aria-hidden="true" />
							</button>
							<span class={cn('w-3 shrink-0 text-center font-mono text-2xs font-medium tabular-nums', !chosen && 'text-muted-foreground')}>
								{segment.index + 1}
							</span>
							{#if segment.scene.found}
								<span class={cn('min-w-0 truncate', chosen ? 'font-semibold' : 'font-medium')} title={segment.scene.name}>{segment.scene.name}</span>
							{:else}
								<TriangleAlertIcon class={cn('size-3.5 shrink-0', !chosen && 'text-warning')} aria-hidden="true" />
								<span class="min-w-0 truncate font-mono text-xs" title="없는 장면입니다">{segment.scene.id}</span>
							{/if}
						</div>
						<ul class="grid grid-cols-[repeat(auto-fill,minmax(var(--spacing-thumb),1fr))] gap-1.5 px-pane pt-1.5 pb-2">
							{#each segment.stops as item (item.index)}
								{@const current = item.index === stop}
								<li>
									<button
										type="button"
										aria-label="정지 자리 {item.index + 1}"
										aria-pressed={current}
										onclick={() => onselect(item.index)}
										class={cn(
											'relative block w-full overflow-hidden bg-muted',
											current && 'after:pointer-events-none after:absolute after:inset-0 after:border-2 after:border-selected'
										)}
										style:aspect-ratio="{view.deck.canvas.w} / {view.deck.canvas.h}"
									>
										<img src={thumbOf(view.deck.id, item.index)} alt="" loading="lazy" class="size-full object-cover" />
										<span
											class={cn(
												'absolute right-0 bottom-0 z-10 px-1 font-mono text-2xs font-medium tabular-nums',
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
				</li>
			{/each}
		</ol>
	</ScrollArea>
</div>
