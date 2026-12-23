<script lang="ts">
	import { createDraggable } from '@dnd-kit/svelte';
	import GripVertical from '@lucide/svelte/icons/grip-vertical';
	import Layers from '@lucide/svelte/icons/layers';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { dragSensors } from './drag.client.ts';
	import type { EditorPart, WatchPicture } from './editor.client.ts';
	import { entrance, type Pictures, type Row } from './segment-list.client.ts';
	import SegmentStop from './SegmentStop.svelte';

	let { view, actions, row, pictures, watchPicture, retry, instruction, moving, placement, onkey }: EditorPart & {
		row: Row; pictures: Pictures; watchPicture: WatchPicture; retry(): void; instruction: string; moving: boolean;
		placement: 'before' | 'after' | null; onkey(event: KeyboardEvent, row: Row): void;
	} = $props();
	const drag = createDraggable({
		sensors: dragSensors,
		get id() { return 'segment:' + row.id; },
		get disabled() { return !view.writable; }
	});
	const selected = $derived(view.target?.segment === row.id);
	const entry = $derived(entrance(view, row.segment));
	const issues = $derived(view.warnings.filter(({ path }) => path.startsWith('/segments/' + row.index + '/')));
	const points = $derived([row.segment.range?.[0] ?? 0, ...row.segment.beats.map(({ at }) => at)]);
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
	<div class="segment border-b" class:chosen={selected} data-group={row.id}>
		<h3>
			<button type="button" class="heading flex w-full items-center gap-2 px-3 text-left hover:bg-accent"
				class:cursor-grab={view.writable} class:touch-none={view.writable} data-segment-id={row.id}
				aria-current={selected ? 'true' : undefined} aria-describedby={view.writable ? instruction : undefined}
				title={row.title + ' · ' + row.scene} onclick={() => actions.select({ segment: row.id, beat: 0 })}
				onkeydown={(event) => onkey(event, row)} {@attach view.writable ? drag.attach : undefined}>
				<span class="text-2xs tabular-nums text-muted-foreground">{row.index + 1}</span>
				<span class="min-w-0 flex-1 truncate font-medium">{row.title}</span>
				{#if view.writable}<GripVertical size={14} class="text-muted-foreground" aria-hidden="true" />{/if}
			</button>
		</h3>
		{#if row.missing || issues.length}
			<p class="px-3 pb-2 text-2xs wrap-anywhere text-warning" title={issues.map((issue) => issue.message).join('\n')}>
				{row.missing ? '장면 없음 · ' + row.scene : issues[0]?.message}
			</p>
		{/if}
		<div class="stop-grid" data-stop-grid={row.id}>
			{#each points as progress, beat (beat)}
				<SegmentStop index={row.first + beat} {beat} {progress} title={row.title} missing={row.missing}
					selected={selected && !!view.target && 'beat' in view.target && view.target.beat === beat}
					{pictures} {watchPicture} {retry} canvas={view.deck.canvas} select={() => actions.select({ segment: row.id, beat })} />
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
