<!-- 전체 보기의 한 칸. 목록과 같은 그림을 쓰고, 누르면 고르고 두 번 누르면 연다. -->
<script lang="ts">
	import { createDraggable } from '@dnd-kit/svelte';
	import { dragSensors } from './drag.client.ts';
	import type { EditorPart } from './editor.client.ts';
	import MarkedText from './MarkedText.svelte';
	import { copiedPicture, type Row } from './segment-list.client.ts';
	import type { Mark } from './segment-order.client.ts';
	import type { Excerpt } from './segment-search.client.ts';
	import SlidePicture from './SlidePicture.svelte';
	import { shotOf } from './take-view.client.ts';

	let { view, row, excerpt, instruction, stop, chosen, moving, side, onkey, pick, open }: Pick<EditorPart, 'view'> & {
		row: Row;
		/** 제목 밖에서 찾았으면 맞은 자리의 글 */
		excerpt: Excerpt | null;
		instruction: string;
		/** Tab이 멈추는 칸. 다른 칸에는 방향키로 간다 */
		stop: boolean;
		chosen: boolean;
		moving: boolean;
		/** 집은 것이 이 칸의 앞이나 뒤에 놓인다 */
		side: Mark['side'] | null;
		onkey(event: KeyboardEvent, row: Row): void;
		pick(event: MouseEvent, row: Row): void;
		open(event: MouseEvent, row: Row): void;
	} = $props();
	const drag = createDraggable({
		sensors: dragSensors,
		get id() { return 'tile:' + row.id; },
		get disabled() { return !view.writable; }
	});
	const selected = $derived(view.target?.segment === row.id);
	/** 하나만 골랐으면 그림의 테두리로 충분하다. 바탕까지 깔면 그 칸의 글만 안으로 들여 쓴 것처럼 보인다 */
	const tinted = $derived(chosen && view.chosen.length > 1);
	const takes = $derived(row.segment.takes?.length ?? 0);
	const section = $derived(view.deck.sections?.find(({ id }) => id === row.segment.section));
	const facts = $derived(row.missing ? '컴포넌트 없음' :
		[row.segment.beats.length > 0 && `장면 ${row.segment.beats.length + 1}개`, takes > 0 && `버전 ${takes}개`].filter(Boolean).join(' · '));
</script>

<li class="min-w-0" data-segment-index={row.index} data-drop={side} class:moving>
	<button type="button" class="tile" class:tinted class:current={selected} class:cursor-grab={view.writable} data-segment-id={row.id}
		tabindex={stop ? 0 : -1} aria-current={selected ? 'true' : undefined} aria-pressed={chosen} aria-describedby={instruction} title={row.title + ' · ' + row.scene}
		onclick={(event) => pick(event, row)} ondblclick={(event) => open(event, row)} onkeydown={(event) => onkey(event, row)}
		onmousedown={(event) => { if (event.shiftKey) event.preventDefault(); }} {@attach view.writable ? drag.attach : undefined}>
		<SlidePicture shot={row.missing ? null : shotOf(view, row.segment)} source={copiedPicture.get(row.segment)} canvas={view.deck.canvas} ahead={false} />
		<span class="flex min-w-0 gap-1.5">
			<span class="shrink-0 tabular-nums text-muted-foreground">{row.index + 1}</span>
			<span class="truncate font-medium">{row.title}</span>
		</span>
		{#if section}<span class="truncate text-2xs text-muted-foreground" title={section.name}>구역 · {section.name}</span>{/if}
		{#if excerpt}<span class="truncate text-2xs text-muted-foreground" data-excerpt>{excerpt.place} · <MarkedText parts={excerpt.parts} /></span>{/if}
		{#if row.segment.skip || facts}
			<span class="flex min-w-0 gap-1.5 text-2xs text-muted-foreground">
				{#if row.segment.skip}<span class="shrink-0 font-medium">제외</span>{/if}
				{#if facts}<span class={['truncate', row.missing && 'text-warning']}>{facts}</span>{/if}
			</span>
		{/if}
	</button>
</li>

<style>
	li { position: relative; }
	/* 칸 사이의 여백 한가운데에 긋는다. 줄의 끝과 다음 줄의 처음은 같은 틈이어도 가리킨 칸의 옆에 선다. */
	li[data-drop]::after {
		content: ''; position: absolute; z-index: 1; inset-block: 0; width: 0.25rem; border-radius: 0.125rem; background: var(--selected);
	}
	li[data-drop='before']::after { left: calc(var(--between) / -2 - 0.125rem); }
	li[data-drop='after']::after { right: calc(var(--between) / -2 - 0.125rem); }
	li.moving { opacity: 0.45; }
	/* 손가락으로 쓸면 격자가 넘어가고, 누르고 있으면 집는다. 그때 iOS가 그림 저장 메뉴를 띄우지 않게 한다. */
	.tile {
		display: grid; align-content: start; gap: 0.25rem; width: 100%; padding: 0.375rem; text-align: left; border-radius: var(--radius-md);
		user-select: none; touch-action: pan-y pinch-zoom; -webkit-touch-callout: none;
	}
	.tile > :global([data-picture]) { margin-bottom: 0.125rem; }
	@media (hover: hover) { .tile:hover { background: var(--accent); } }
	.tile.tinted { background: color-mix(in oklab, var(--selected) 14%, var(--background)); }
	/* 그림이 칸을 채워 안쪽에 그은 outline은 반쯤 가린다. 칸의 테두리에 색을 입히고 그림 위에 한 줄을 더 긋는다. */
	.tile.current > :global([data-picture]) { border-color: var(--selected); }
	.tile.current > :global([data-picture])::after { content: ''; position: absolute; inset: 0; border: 1px solid var(--selected); }
	.tile:focus-visible { outline: 2px solid var(--ring); outline-offset: -1px; }
</style>
