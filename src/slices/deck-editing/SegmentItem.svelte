<script lang="ts">
	import { createDraggable } from '@dnd-kit/svelte';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Layers from '@lucide/svelte/icons/layers';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { dragSensors } from './drag.client.ts';
	import type { EditorPart } from './editor.client.ts';
	import { changedWord } from './history.client.ts';
	import { shelf } from './picture-shelf.svelte.ts';
	import { entrance, type Row } from './segment-list.client.ts';
	import SlidePicture from './SlidePicture.svelte';
	import { shotOf } from './take-view.client.ts';

	let { view, actions, row, instruction, moving, placement, onkey, chosen, pick, menu, menuOpen }: EditorPart & {
		row: Row; instruction: string; moving: boolean;
		placement: 'before' | 'after' | null; onkey(event: KeyboardEvent, row: Row): void;
		chosen: boolean;
		pick(event: MouseEvent, row: Row, beat?: number): void;
		menu(at: { x: number; y: number } | HTMLElement, row: Row): void; menuOpen: boolean;
	} = $props();
	const uid = $props.id();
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
	/** 보고 있는 단계. 이 구간이 아니거나 전환을 보고 있으면 null이다 */
	const beat = $derived(selected && view.target && 'beat' in view.target ? view.target.beat : null);
	/** 다 펼친 마지막 단계의 그림 */
	const shot = $derived(row.missing ? null : shotOf(view, row.segment));
	const failed = $derived(!!shot && shelf.failed(shot.key));
	const takes = $derived(row.segment.takes?.length ?? 0);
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
		<div class="relative">
			<h3>
				<button type="button" class="card grid w-full text-left hover:bg-accent" class:cursor-grab={view.writable} data-segment-id={row.id}
					tabindex="0" aria-current={selected ? 'true' : undefined} aria-pressed={chosen}
					aria-describedby={mark || takes ? instruction + ' ' + uid : instruction}
					title={row.title + ' · ' + row.scene} onclick={(event) => pick(event, row)}
					onmousedown={keepSelection} onkeydown={(event) => onkey(event, row)} {@attach view.writable ? drag.attach : undefined}>
					<span class="number text-2xs tabular-nums text-muted-foreground">{row.index + 1}</span>
					<SlidePicture {shot} canvas={view.deck.canvas} />
					<span class="name truncate font-medium">{row.title}</span>
				</button>
			</h3>
			<!-- 방향키로 지금 구간을 바꾸므로 Tab은 지금 구간의 메뉴에만 멈춘다 -->
			<button type="button" class="more absolute grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-background hover:text-foreground"
				tabindex={selected ? 0 : -1} aria-label={row.title + ' 메뉴'} aria-haspopup="menu" aria-expanded={menuOpen} title="구간 메뉴"
				onclick={(event) => menu(event.currentTarget, row)}><Ellipsis size={16} aria-hidden="true" /></button>
		</div>
		{#if points.length > 1 || takes || mark || failed}
			<div class="under flex items-start gap-1">
				{#if points.length > 1}
					<div class="flex min-w-0 flex-wrap" role="group" aria-label={row.title + ' 단계'} data-stop-grid={row.id}>
						{#each points as progress, at (at)}
							{@const name = (at ? '멈춤점 ' + at : '도착') + ', 진행도 ' + Math.round(progress * 100) + '%'}
							<button type="button" class="point rounded-sm text-2xs tabular-nums" data-stop={row.first + at} aria-pressed={beat === at}
								aria-label={`${row.title}, 단계 ${at + 1}, ${name}`} title={name}
								onmousedown={keepSelection} onclick={(event) => pick(event, row, at)}>{at + 1}</button>
						{/each}
					</div>
				{/if}
				<span class="marks ml-auto flex shrink-0 items-center gap-1 text-2xs">
					{#if shot && failed}
						<button type="button" class="again flex items-center gap-1 rounded-sm px-1 hover:bg-accent"
							aria-label={row.title + ' 그림 다시 시도'} title="그림 다시 시도" onclick={() => shelf.retry(shot.key)}>
							<RotateCw size={12} aria-hidden="true" />다시
						</button>
					{/if}
					{#if mark || takes}
						<span id={uid} class="flex items-center gap-1">
							{#if mark}<span class="font-medium text-warning" data-version-mark>{mark}</span>{/if}
							{#if takes}<span class="rounded-sm bg-muted px-1.5 font-medium tabular-nums text-muted-foreground" data-take-count>버전 {takes}</span>{/if}
						</span>
					{/if}
				</span>
			</div>
		{/if}
		{#if row.missing || issues.length}
			<p class="pr-3 pb-2 pl-7 text-2xs wrap-anywhere text-warning" title={issues.map((issue) => issue.message).join('\n')}>
				{row.missing ? '장면 없음 · ' + row.scene : issues[0]?.message}
			</p>
		{/if}
	</div>
</li>

<style>
	li { position: relative; }
	li[data-drop]::after { content: ''; height: 0.1875rem; background: var(--selected); position: absolute; inset-inline: 0; z-index: 1; }
	li[data-drop='before']::after { top: 0; }
	li[data-drop='after']::after { bottom: 0; }
	li.moving { outline: 2px solid var(--ring); outline-offset: -2px; }
	.segment.chosen { background: var(--muted); }
	/* 그림 한 장이 목록의 폭을 채운다. 제목 줄의 오른쪽 끝은 ⋯ 단추의 자리다. 손가락으로 쓸면 목록이 넘어가고, 누르고 있으면 집는다. */
	.card {
		--gutter: 1.375rem; padding: 0.625rem 0.75rem 0.5rem 0.375rem; column-gap: 0.375rem;
		grid-template-columns: var(--gutter) minmax(0, 1fr); touch-action: pan-y pinch-zoom;
	}
	.number { text-align: right; line-height: 1rem; }
	.name { grid-column: 2; padding: 0.375rem 1.875rem 0 0; }
	.current .card :global([data-picture]) { outline: 2px solid var(--selected); outline-offset: 1px; }
	.under { margin-top: -0.375rem; padding: 0 0.75rem 0.5rem 1.625rem; }
	.marks, .again { min-height: 1.375rem; }
	.point { min-width: 1.375rem; min-height: 1.375rem; border: 1px solid transparent; }
	.point:hover { background: var(--accent); }
	.point[aria-pressed='true'] { border-color: var(--selected); color: var(--selected); font-weight: 600; }
	.more { right: 0.5rem; bottom: 0.25rem; opacity: 0; }
	.segment:hover .more, .segment.current .more, .more:focus-visible, .more[aria-expanded='true'] { opacity: 1; }
	@media (hover: none) {
		.more { width: 2.75rem; height: 2.75rem; right: 0; bottom: -0.25rem; opacity: 1; }
		.name { padding-right: 2.5rem; }
		.point, .again, .marks { min-height: 2.75rem; }
		.point { min-width: 2.75rem; }
		.under { margin-top: 0; padding-bottom: 0.25rem; }
	}
	.entrance { min-height: 2rem; border-bottom: 1px solid var(--border); background: var(--muted); }
	.entrance[aria-pressed='true'] { color: var(--selected); }
	.entrance:hover { background: var(--accent); }
	button:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
</style>
