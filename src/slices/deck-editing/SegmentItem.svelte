<script lang="ts">
	import { untrack } from 'svelte';
	import { createDraggable } from '@dnd-kit/svelte';
	import AtSign from '@lucide/svelte/icons/at-sign';
	import Blend from '@lucide/svelte/icons/blend';
	import Contrast from '@lucide/svelte/icons/contrast';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import GalleryHorizontalEnd from '@lucide/svelte/icons/gallery-horizontal-end';
	import Layers from '@lucide/svelte/icons/layers';
	import Link from '@lucide/svelte/icons/link';
	import RotateCw from '@lucide/svelte/icons/rotate-cw';
	import Shapes from '@lucide/svelte/icons/shapes';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import ZoomIn from '@lucide/svelte/icons/zoom-in';
	import { missingMedia } from './editor-clipboard.client.ts';
	import { mediaRefs } from './media.client.ts';
	import { deckUrl } from './save-api.wire.ts';
	import { dragSensors } from './drag.client.ts';
	import type { EditorPart } from './editor.client.ts';
	import { changedWord } from './history.client.ts';
	import { shelf } from './picture-shelf.svelte.ts';
	import { copiedPicture, entrance, type Row } from './segment-list.client.ts';
	import type { Excerpt } from './segment-search.client.ts';
	import SlidePicture from './SlidePicture.svelte';
	import { shotOf } from './take-view.client.ts';

	let { view, row, excerpt, small, instruction, moving, stop, placement, onkey, chosen, pick, enter, cite, menu, menuOpen }: Pick<EditorPart, 'view'> & {
		row: Row;
		/** 제목 밖에서 찾았으면 맞은 자리의 글 */
		excerpt: Excerpt | null;
		/** 작은 그림 옆에 제목을 놓고, 단계 번호는 지금 구간만 펼친다 */
		small: boolean;
		instruction: string; moving: boolean;
		/** Tab이 멈추는 줄. 다른 줄과 이 줄의 전환·단계 단추에는 방향키로 간다 */
		stop: boolean;
		placement: 'before' | 'after' | null; onkey(event: KeyboardEvent, row: Row): void;
		chosen: boolean;
		pick(event: MouseEvent, row: Row, beat?: number): void;
		enter(event: MouseEvent, row: Row): void;
		/** 에이전트용 주소를 복사한다. 고른 줄이면 고른 것 모두, 아니면 이 줄 하나다 */
		cite(row: Row): void;
		menu(at: { x: number; y: number } | HTMLElement, row: Row): void; menuOpen: boolean;
	} = $props();
	const uid = $props.id();
	const drag = createDraggable({
		sensors: dragSensors,
		get id() { return 'segment:' + row.id; },
		get disabled() { return !view.writable; }
	});
	const selected = $derived(view.target?.segment === row.id);
	/** 무대를 다시 그리는 동안에는 앞서 받은 경고를 그대로 둔다. 그때마다 걷으면 경고 줄이 접혔다 펴지며 목록이 튄다 */
	let known = untrack(() => entrance(view, row.segment));
	const entry = $derived.by(() => {
		const next = entrance(view, row.segment);
		if (!view.preview?.pending || next.kind !== known.kind || next.visible !== known.visible) known = next;
		return known;
	});
	const entering = $derived(selected && !!view.target && 't' in view.target);
	/** 글 없이도 다른 전환이 섞인 자리가 눈에 띄게 종류마다 그림을 달리한다 */
	const icons = new Map([
		['crossfade', Blend], ['fade', Contrast], ['push', GalleryHorizontalEnd], ['zoom', ZoomIn], ['morph', Shapes], ['continue', Link]
	]);
	const EntryIcon = $derived(icons.get(entry.kind) ?? Layers);
	let missingFile = $state(false);
	$effect(() => {
		missingFile = false;
		if (!row.segment.skip) return;
		const hashes = [...mediaRefs([row.segment])].map((ref) => ref.slice(6));
		const url = deckUrl({ id: view.deck.id, workspace: view.workspace });
		if (!url || !hashes.length) return;
		const abort = new AbortController();
		void missingMedia(url, hashes, fetch, abort.signal).then((lost) => {
			if (!abort.signal.aborted) missingFile = !!lost?.length;
		});
		return () => abort.abort();
	});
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
	const stepped = $derived(points.length > 1 && (!small || selected));
	const marked = $derived(!!mark || takes > 0);
	const cited = $derived(chosen && view.chosen.length > 1 ? `고른 슬라이드 ${view.chosen.length}장의 에이전트용 주소 복사` : '에이전트용 주소 복사');
</script>

{#snippet marks()}
	{#if marked}
		<span id={uid} class="flex items-center gap-1">
			{#if mark}<span class="font-medium text-warning" data-version-mark>{mark}</span>{/if}
			{#if takes}<span class="rounded-sm bg-muted px-1.5 font-medium tabular-nums text-muted-foreground" data-take-count>버전 {takes}개</span>{/if}
		</span>
	{/if}
{/snippet}

<li data-segment-index={row.index} data-drop={placement} class:moving>
	{#if entry.warning}
		<button type="button" class="entrance flex w-full items-center gap-2 px-2 text-left text-2xs text-warning hover:bg-accent"
			tabindex="-1" data-entry={row.id} data-warning={row.id} aria-label={entry.title + ', ' + row.title} aria-pressed={entering}
			title={entry.warning} onclick={(event) => enter(event, row)} onkeydown={(event) => onkey(event, row)}>
			<TriangleAlert size={14} aria-hidden="true" />
			<span class="truncate">{entry.title}</span>
		</button>
	{/if}
	<!-- svelte-ignore a11y_no_static_element_interactions (같은 명령이 ⋯ 단추와 단축키에도 있다) -->
	<div class="segment border-b" class:small class:chosen class:current={selected} class:found={excerpt} data-group={row.id}
		onkeydown={(event) => onkey(event, row)} oncontextmenu={(event) => { event.preventDefault(); menu({ x: event.clientX, y: event.clientY }, row); }}>
		<div class="head relative">
			{#if entry.visible && !entry.warning}
				<button type="button" class="turn absolute grid place-items-center rounded-sm text-muted-foreground hover:text-foreground"
					tabindex="-1" data-entry={row.id} aria-label={entry.title + ', ' + row.title} aria-pressed={entering} title={entry.title} onclick={(event) => enter(event, row)}>
					<EntryIcon size={14} aria-hidden="true" />
				</button>
			{/if}
			<h3>
				<button type="button" class={['card grid w-full text-left', { excluded: row.segment.skip }]} class:cursor-grab={view.writable} data-segment-id={row.id}
					tabindex={stop ? 0 : -1} aria-current={selected ? 'true' : undefined} aria-pressed={chosen}
					aria-describedby={marked && !small ? instruction + ' ' + uid : instruction}
					title={row.title + ' · ' + row.scene} onclick={(event) => pick(event, row)}
					onmousedown={keepSelection} {@attach view.writable ? drag.attach : undefined}>
					<span class="number text-2xs tabular-nums text-muted-foreground">{row.index + 1}{#if row.segment.skip}<span class="block whitespace-nowrap font-medium">제외</span>{/if}</span>
					<SlidePicture {shot} source={copiedPicture.get(row.segment)} canvas={view.deck.canvas} />
					<span class={['name font-medium', small ? 'line-clamp-2' : 'truncate']}>{row.title}</span>
					{#if small && (marked || (points.length > 1 && !stepped))}
						<span class="facts flex items-center gap-1.5 truncate text-2xs text-muted-foreground">
							{#if points.length > 1 && !stepped}<span data-step-count>장면 {points.length}개</span>{/if}
							{@render marks()}
						</span>
					{/if}
					{#if excerpt}
						<span class="excerpt truncate text-2xs text-muted-foreground" data-excerpt>{excerpt.place} · {#each excerpt.parts as { text, hit }, at (at)}{#if hit}<strong class="font-semibold text-foreground">{text}</strong>{:else}{text}{/if}{/each}</span>
					{/if}
				</button>
			</h3>
			<!-- Tab은 한 줄의 제목과 이 두 단추에만 멈춘다 -->
			{#if !view.peek}
				<button type="button" class="cite absolute grid size-7 place-items-center rounded-md text-muted-foreground hover:text-foreground"
					tabindex={stop ? 0 : -1} aria-label={row.title + ' ' + cited} title={cited} data-cite
					onclick={() => cite(row)}><AtSign size={16} aria-hidden="true" /></button>
			{/if}
			<button type="button" class="more absolute grid size-7 place-items-center rounded-md text-muted-foreground hover:text-foreground"
				tabindex={stop ? 0 : -1} aria-label={row.title + ' 메뉴'} aria-haspopup="menu" aria-expanded={menuOpen} title="슬라이드 메뉴"
				onclick={(event) => menu(event.currentTarget, row)}><Ellipsis size={16} aria-hidden="true" /></button>
		</div>
		{#if stepped || failed || (marked && !small)}
			<div class="under flex items-start gap-1">
				{#if stepped}
					<!-- 이름 없이 번호만 두면 버전의 번호로 읽힌다 -->
					<span class="points shrink-0 text-2xs text-muted-foreground" aria-hidden="true">장면</span>
					<div class="flex min-w-0 flex-wrap" role="group" aria-label={row.title + '의 장면'} data-stop-grid={row.id}>
						{#each points as progress, at (at)}
							{@const name = '장면 ' + (at + 1) + ', 진행도 ' + Math.round(progress * 100) + '%'}
							<button type="button" class="point rounded-sm text-2xs tabular-nums" tabindex="-1" data-stop={row.first + at} aria-pressed={beat === at}
								aria-label={`${row.title}, ${name}`} title={name}
								onmousedown={keepSelection} onclick={(event) => pick(event, row, at)}>{at + 1}</button>
						{/each}
					</div>
				{/if}
				<span class="marks ml-auto flex shrink-0 items-center gap-1 text-2xs">
					{#if shot && failed}
						<button type="button" class="again flex items-center gap-1 rounded-sm px-1 hover:bg-background" tabindex={stop ? 0 : -1}
							aria-label={row.title + ' 그림 다시 시도'} title="그림 다시 시도" onclick={() => shelf.retry(shot.key)}>
							<RotateCw size={12} aria-hidden="true" />다시
						</button>
					{/if}
					{#if !small}{@render marks()}{/if}
				</span>
			</div>
		{/if}
		{#if row.segment.skip && (row.segment.scene === 'placeholder' || missingFile)}
			<p class="issue text-2xs text-warning">{missingFile ? '그림이나 영상이 없습니다.' : '비워 둔 칸이 있습니다.'}</p>
		{/if}
		{#if row.missing || issues.length}
			<p class="issue text-2xs wrap-anywhere text-warning" title={issues.map((issue) => issue.message).join('\n')}>
				{row.missing ? '컴포넌트 없음 · ' + row.scene : issues[0]?.message}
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
	/* --below는 찾은 글 한 줄의 높이다. ⋯ 단추는 그 위의 제목 줄에 남는다. */
	.segment { --gutter: 1.375rem; --below: 0rem; }
	.segment.found { --below: 1.25rem; }
	/* 올린 표시는 줄 전체에 깐다. 제목 단추에만 깔면 그 단추가 겹쳐 선 번호 줄의 위쪽을 가린다 */
	@media (hover: hover) { .segment:hover { background: var(--accent); } }
	/* 우선순위가 같으므로 위 규칙 뒤에 둔다. 고른 줄은 마우스를 올려도 고른 색이 남는다 */
	.segment.chosen { background: color-mix(in oklab, var(--selected) 12%, var(--background)); }
	/* 그림 한 장이 목록의 폭을 채운다. 제목 줄의 오른쪽 끝은 ⋯ 단추의 자리다. 손가락으로 쓸면 목록이 넘어가고, 누르고 있으면 집는다. 그때 iOS가 그림 저장 메뉴를 띄우지 않게 한다. */
	.card {
		padding: 0.625rem 0.75rem 0.5rem 0.375rem; column-gap: 0.375rem;
		grid-template-columns: var(--gutter) minmax(0, 1fr); touch-action: pan-y pinch-zoom; -webkit-touch-callout: none;
	}
	/* 이 구간으로 들어오는 전환. 번호 아래의 여백에 두어 구간의 높이를 늘리지 않는다. */
	.turn { z-index: 1; top: 1.875rem; left: 0.375rem; width: var(--gutter); height: 1.375rem; border: 1px solid transparent; }
	.head:has(.excluded) .turn { top: 2.875rem; }
	.turn[aria-pressed='true'] { border-color: var(--selected); color: var(--selected); }
	.excluded :global(.picture) { opacity: 0.5; }
	.number { text-align: right; line-height: 1rem; }
	.name { grid-column: 2; padding: 0.375rem 1.875rem 0 0; }
	.excerpt { grid-column: 2; line-height: 1rem; padding-top: 0.25rem; }
	.current .card :global([data-picture]) { outline: 2px solid var(--selected); outline-offset: 1px; }
	.under { margin-top: -0.375rem; padding: 0 0.75rem 0.5rem calc(var(--gutter) + 0.25rem); }
	.issue { padding: 0 0.75rem 0.5rem calc(var(--gutter) + 0.75rem); }
	.marks, .again { min-height: 1.375rem; }
	.points { padding-left: 0.5rem; line-height: 1.375rem; }
	/* 제목 단추보다 위에 두어 겹친 자리를 눌러도 번호가 받는다 */
	.point, .again { position: relative; }
	.point { min-width: 1.375rem; min-height: 1.375rem; border: 1px solid transparent; }
	.point:hover { background: var(--background); }
	.point[aria-pressed='true'] { border-color: var(--selected); color: var(--selected); font-weight: 600; }
	.cite, .more { opacity: 0; }
	.more { right: 0.5rem; bottom: calc(0.25rem + var(--below)); }
	/* 그림의 오른쪽 위 구석. 어두운 그림 위에서도 보이게 바탕색을 두른다. */
	.cite { top: 0.75rem; right: 0.875rem; }
	.cite :global(svg) { filter: drop-shadow(0 0 1px var(--background)) drop-shadow(0 0 1px var(--background)) drop-shadow(0 0 2px var(--background)); }
	.segment:hover :is(.cite, .more), .segment.current .more, :is(.cite, .more):focus-visible, .more[aria-expanded='true'] { opacity: 1; }
	/* 펼친 화면에서 목록이 무대만큼 넓어져도 한 화면에 여러 장이 보여야 한다. */
	@container slide-list (min-width: 32rem) {
		.segment:not(.small) .card {
			grid-template: auto 1fr / var(--gutter) min(36%, 14rem) minmax(0, 1fr);
			align-items: start;
		}
		.segment:not(.small) .card > :global(.picture) { grid-area: 1 / 2 / 3; }
		.segment:not(.small) :is(.name, .excerpt) { grid-column: 3; padding-right: 3rem; }
	}
	/* 작은 그림. 그림 오른쪽에 제목 두 줄과 딸린 것 한 줄이 서고, ⋯ 단추는 딸린 것 줄의 끝에, 주소 단추는 제목 첫 줄의 끝에 놓인다. 목록이 좁으면 그림도 함께 준다. */
	.small .card {
		grid-template: auto minmax(0, 1fr) / var(--gutter) clamp(4rem, 36%, 6rem) minmax(0, 1fr); padding-block: 0.5rem; align-items: start;
	}
	.small .card > :global(.picture) { grid-area: 1 / 2 / 3; }
	.small .name { grid-area: 1 / 3; line-height: 1.125rem; padding: 0 1.5rem 0 0.125rem; }
	.small .facts { grid-area: 2 / 3; line-height: 1rem; padding: 0.125rem 1.75rem 0 0.125rem; }
	.small .excerpt { grid-area: 3 / 2 / 4 / 4; }
	.small .cite, .small .more { height: 1.5rem; right: 0.375rem; }
	.small .cite { top: 0.3125rem; }
	.small .cite :global(svg) { filter: none; }
	.small .turn { top: 1.625rem; }
	.small .under { margin-top: -0.125rem; padding-bottom: 0.375rem; }
	@media (hover: none) {
		.segment { --gutter: 2.375rem; }
		.number { text-align: center; }
		.turn { top: 1.25rem; left: 0.1875rem; width: 2.75rem; height: 2.75rem; }
		/* 늘 보이므로 그림을 가리지 않게 두 단추를 나란히 놓는다. */
		.cite, .more { width: 2.75rem; height: 2.75rem; right: 0; bottom: calc(var(--below) - 0.25rem); opacity: 1; }
		.name { padding-right: 5.25rem; }
		.point, .again, .marks { min-height: 2.75rem; }
		.points { line-height: 2.75rem; }
		.point { min-width: 2.75rem; }
		.under { margin-top: 0; padding-bottom: 0.25rem; }
		.small .turn { top: 1.25rem; }
		.small .cite, .small .more { height: 2.75rem; right: 0; bottom: calc(0.25rem + var(--below)); }
		.cite, .small .cite { top: auto; right: 2.75rem; }
		.cite :global(svg) { filter: none; }
		.small .name, .small .facts { padding-right: 5rem; }
	}
	.entrance { min-height: 2rem; border-bottom: 1px solid var(--border); background: var(--muted); }
	.entrance[aria-pressed='true'] { color: var(--selected); }
	.entrance:hover { background: var(--accent); }
	button:focus-visible { outline: 2px solid var(--ring); outline-offset: -2px; }
</style>
