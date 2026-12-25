<script lang="ts">
	import { createDraggable } from '@dnd-kit/svelte';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Layers from '@lucide/svelte/icons/layers';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { dragSensors } from './drag.client.ts';
	import type { EditorPart, WatchPicture } from './editor.client.ts';
	import { changedWord } from './history.client.ts';
	import { entrance, pictureLook, type Pictures, type Row } from './segment-list.client.ts';
	import SegmentStop from './SegmentStop.svelte';

	let { view, actions, row, pictures, watchPicture, retry, instruction, moving, placement, onkey, chosen, pick, menu, menuOpen }: EditorPart & {
		row: Row; pictures: Pictures; watchPicture: WatchPicture; retry(): void; instruction: string; moving: boolean;
		placement: 'before' | 'after' | null; onkey(event: KeyboardEvent, row: Row): void;
		chosen: boolean;
		pick(event: MouseEvent, row: Row, beat?: number): void;
		menu(at: { x: number; y: number } | HTMLElement, row: Row): void; menuOpen: boolean;
	} = $props();
	const drag = createDraggable({
		sensors: dragSensors,
		get id() { return 'segment:' + row.id; },
		get disabled() { return !view.writable; }
	});
	const selected = $derived(view.target?.segment === row.id);
	const entry = $derived(entrance(view, row.segment));
	const issues = $derived(view.warnings.filter(({ path }) => path.startsWith('/segments/' + row.index + '/')));
	/** Shift를 누른 채 누르면 브라우저가 앞서 누른 자리부터 글을 고른다. 그러면 복사와 복제 키를 브라우저가 받는다. */
	const keepSelection = (event: MouseEvent) => { if (event.shiftKey) event.preventDefault(); };
	/** 보는 지난 판이 이 구간에 한 일 */
	const mark = $derived.by(() => {
		const did = view.peek?.difference;
		if (!did) return '';
		return [changedWord(did, row.id), did.added.includes(row.id) ? '더함' : '', did.moved.includes(row.id) ? '옮김' : '']
			.filter(Boolean).join(' · ');
	});
	const points = $derived([row.segment.range?.[0] ?? 0, ...row.segment.beats.map(({ at }) => at)]);
	const look = $derived(pictureLook(view, row));
</script>

<li data-segment-index={row.index} data-drop={placement} class:moving>
	{#if entry.visible}
		<button type="button" class="entrance flex w-full items-center gap-2 px-2 text-left text-2xs hover:bg-accent"
			class:text-warning={!!entry.warning} data-entry={row.id} data-warning={entry.warning ? row.id : undefined}
			aria-label={entry.title + ', ' + row.title} aria-pressed={selected && !!view.target && 't' in view.target}
			title={entry.warning || entry.title} onclick={() => actions.select({ segment: row.id, t: 0.5 })}>
			{#if entry.warning}<TriangleAlert size={14} aria-hidden="true" />{:else}<Layers size={14} aria-hidden="true" />{/if}
			<span class="truncate">{entry.title}</span>
		</button>
	{/if}
	<!-- svelte-ignore a11y_no_static_element_interactions (같은 명령이 ⋯ 단추와 단축키에도 있다) -->
	<div class="segment border-b" class:chosen class:current={selected} data-group={row.id}
		oncontextmenu={(event) => { event.preventDefault(); menu({ x: event.clientX, y: event.clientY }, row); }}>
		<h3 class="relative">
			<button type="button" class="heading flex w-full items-center gap-2 pr-10 pl-3 text-left hover:bg-accent"
				class:cursor-grab={view.writable} class:touch-none={view.writable} data-segment-id={row.id} tabindex="0"
				aria-current={selected ? 'true' : undefined} aria-pressed={chosen} aria-describedby={instruction}
				title={row.title + ' · ' + row.scene} onclick={(event) => pick(event, row)}
				onmousedown={keepSelection} onkeydown={(event) => onkey(event, row)} {@attach view.writable ? drag.attach : undefined}>
				<span class="text-2xs tabular-nums text-muted-foreground">{row.index + 1}</span>
				<span class="min-w-0 flex-1 truncate font-medium">{row.title}</span>
				{#if mark}<span class="shrink-0 text-2xs font-medium text-warning" data-version-mark>{mark}</span>{/if}
			</button>
			<!-- 방향키로 지금 구간을 바꾸므로 Tab은 지금 구간의 메뉴에만 멈춘다 -->
			<button type="button" class="more absolute inset-y-0 right-1.5 my-auto grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground"
				tabindex={selected ? 0 : -1} aria-label={row.title + ' 메뉴'} aria-haspopup="menu" aria-expanded={menuOpen} title="구간 메뉴"
				onclick={(event) => menu(event.currentTarget, row)}><Ellipsis size={16} aria-hidden="true" /></button>
		</h3>
		{#if row.missing || issues.length}
			<p class="px-3 pb-2 text-2xs wrap-anywhere text-warning" title={issues.map((issue) => issue.message).join('\n')}>
				{row.missing ? '장면 없음 · ' + row.scene : issues[0]?.message}
			</p>
		{/if}
		<div class="stop-grid" data-stop-grid={row.id} role="presentation" onmousedown={keepSelection}>
			{#each points as progress, beat (beat)}
				<SegmentStop index={row.first + beat} {beat} {progress} title={row.title} missing={row.missing}
					selected={selected && !!view.target && 'beat' in view.target && view.target.beat === beat}
					{pictures} {look} {watchPicture} {retry} canvas={view.deck.canvas} select={(event) => pick(event, row, beat)} />
			{/each}
		</div>
	</div>
</li>

<style>
	li { position: relative; }
	li[data-drop]::after { content: ''; height: 0.1875rem; background: var(--selected); position: absolute; inset-inline: 0; z-index: 1; }
	li[data-drop='before']::after { top: 0; }
	li[data-drop='after']::after { bottom: 0; }
	li.moving { outline: 2px solid var(--ring); outline-offset: -2px; }
	.heading { min-height: 2.375rem; }
	.segment.chosen { background: var(--muted); }
	.more { opacity: 0; }
	.segment:hover .more, .segment.current .more, .more:focus-visible, .more[aria-expanded='true'] { opacity: 1; }
	@media (hover: none) {
		.heading { min-height: 2.75rem; padding-right: 3.25rem; }
		.more { width: 2.75rem; height: 2.75rem; right: 0.25rem; opacity: 1; }
	}
	.entrance { min-height: 2rem; border-bottom: 1px solid var(--border); background: var(--muted); }
	.entrance[aria-pressed='true'] { color: var(--selected); }
	.entrance:hover { background: var(--accent); }
	.stop-grid {
		--stop-gap: 0.375rem;
		/* 넓을 때는 빈 칸까지 네 열을 유지하고, 좁을 때는 진행률이 들어가는 너비를 지킨다. */
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(max(2.5rem, (100% - 3 * var(--stop-gap)) / 4), 1fr));
		gap: var(--stop-gap);
		padding: 0 0.625rem 0.625rem;
	}
	button:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
</style>
