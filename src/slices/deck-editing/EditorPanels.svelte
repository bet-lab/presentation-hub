<script lang="ts">
	import { onDestroy, untrack, type Snippet } from 'svelte';
	import { Download, Layers, Maximize2, Minimize2, Pencil, Play, PanelRight, Redo2, RotateCcwClock, Undo2 } from '@lucide/svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Resizable from '$hub-ui/ui/resizable/index.ts';
	import DeckScreenLink from './DeckScreenLink.svelte';
	import { editorFinals } from './editor-finals.svelte.ts';
	import { savedTag, type EditorActions } from './editor.client.ts';
	import { redoTitle, undoTitle } from './editor-clipboard.client.ts';
	import type { EditorSnapshot } from './editor-session.client.ts';
	import { keepReopen, readReopen } from './list-look.client.ts';
	import SaveStatus from './SaveStatus.svelte';
	import PresentSetup from './PresentSetup.svelte';

	let { snapshot, actions, exportFile, offline, run, pause, rename, pinActive, pinExpanded, past, setPast, trips, outline, stage, details, overview }: {
		snapshot: EditorSnapshot;
		actions: EditorActions;
		exportFile(restore: () => void): void;
		offline: boolean;
		pause(): void;
		rename(): void;
		pinActive: boolean;
		pinExpanded: boolean;
		/** 내용 자리에 이력을 열어 두었다 */
		past: boolean;
		setPast(open: boolean): void;
		/** 무대의 글을 고치러 가거나 남은 글을 이어서 쓰러 간 횟수 */
		trips: number;
		run(name: 'undo' | 'redo' | 'present' | 'presentAll'): void;
		outline: Snippet<[boolean]>;
		/** 칸을 위아래로 쌓은 좁은 화면인지 넘긴다 */
		stage: Snippet<[stacked: boolean]>;
		details: Snippet;
		/** 세 칸을 덮는 전체 보기. 없으면 덮지 않는다. 덮인 칸은 그대로 두어 무대를 다시 싣지 않는다 */
		overview: Snippet<[stacked: boolean]> | null;
	} = $props();

	let setup: ReturnType<typeof PresentSetup>;
	export function fromHere(current?: boolean) { setup.fromHere(current); }
	const Keeper = editorFinals();
	const life = new AbortController();
	onDestroy(() => life.abort());
	let savingExport = $state(false);
	const iconClass = 'disabled:pointer-events-auto max-sm:size-11 [@media(hover:none)]:size-11';

	async function download(opener: HTMLElement) {
		if (savingExport) return;
		savingExport = true;
		const tag = await savedTag(actions, life.signal);
		savingExport = false;
		if (life.signal.aborted || pinActive || view?.peek) return;
		if (tag === null) {
			actions.notify('저장하지 못한 변경이 있어 내보내지 않았습니다.');
			return;
		}
		exportFile(() => opener.focus({ preventScroll: true }));
	}

	let width = $state(0);
	/** 머리줄의 높이. 폭에 따라 여러 줄이 된다 */
	let bar = $state(0);
	let list: ReturnType<typeof Resizable.Pane> | undefined = $state();
	let pane: ReturnType<typeof Resizable.Pane> | undefined = $state();
	let collapsed = $state(false);
	/** 구간 목록을 접고 슬라이드를 크게 본다. 내용 칸은 필요할 때 제 단추로 따로 펼친다 */
	let wide = $state(false);
	/** 넓게 보기 전에 내용 칸이 펼쳐져 있었다. 접은 배치처럼 브라우저에 남긴다 */
	let reopen = readReopen();
	/** 한 줄에 두면 터치 화면에서 저장이 길어진 동안 제목이 잘린다. 제목과 저장 상태 아래로 도구와 발표 단추를 내린다 */
	const narrow = $derived(width < 900);
	const small = $derived(width > 0 && width < 1024);
	const view = $derived(snapshot.view);
	const title = $derived((view?.peek?.now ?? view?.deck)?.title ?? '');
	/** 버전이 있는 구간이 있다. 지난 판을 보는 동안에는 지금 판의 것을 고르러 가지 않는다 */
	const choosable = $derived(!!view && !view.peek && view.deck.segments.some(({ takes }) => takes));
	const handle = 'z-10 after:w-2 hover:bg-ring focus-visible:bg-ring';

	$effect(() => {
		if (pinExpanded && !small && collapsed) pane?.expand();
	});

	// 요청을 고르거나 쓰기 시작하면 같은 자리를 내준다.
	const pinned = $derived(pinExpanded || pinActive);
	$effect(() => {
		if (pinned) untrack(() => setPast(false));
	});
	// 무대의 글을 고치러 가면 이력을 닫고 접힌 속성을 펼친다.
	$effect(() => {
		if (trips) untrack(() => {
			setPast(false);
			if (!small && collapsed) pane?.expand();
		});
	});

	function togglePast(event: MouseEvent & { currentTarget: HTMLElement }) {
		const open = !past;
		setPast(open);
		if (open && !small && collapsed) pane?.expand();
		// WebKit은 누른 단추에 초점을 두지 않는다. 열면 이력의 제목이 받는다.
		if (!open) event.currentTarget.focus();
	}

	export function showDetails() {
		setPast(false);
		if (!small && pane?.isCollapsed()) pane.expand();
	}

	function toggle() {
		if (pane?.isCollapsed()) pane.expand();
		else pane?.collapse();
	}

	/** 두 옆 칸을 함께 접는다. 끝내면 접기 전의 폭으로 돌아가고, 전부터 접어 둔 내용 칸은 접힌 채로 둔다. */
	function widen() {
		if (wide) {
			list?.expand();
			if (reopen) pane?.expand();
			return;
		}
		// 목록을 먼저 접어야 그때의 내용 칸이 남는다.
		list?.collapse();
		pane?.collapse();
	}

	/** 손잡이의 Enter는 배치가 바뀐 것을 알리지 않고 목록만 접는다. 알리는 길로 접고 편다. */
	function press(event: KeyboardEvent) {
		if (event.key !== 'Enter' || event.defaultPrevented) return;
		event.preventDefault();
		if (wide) widen();
		else list?.collapse();
	}

	/** 손잡이로 목록을 접어도 넓게 보기다. 처음 받는 배치는 이 브라우저에 남아 있던 것이다. */
	let before: readonly number[] | null = null;
	function arranged(sizes: readonly number[]) {
		if (before?.[0] && sizes[0] === 0) keepReopen(reopen = before[2] !== 0);
		before = sizes;
		wide = sizes[0] === 0;
		collapsed = sizes[2] === 0;
	}

	/** 목록에서 할 일이 있으면 접은 목록을 펼친다. */
	export function showOutline() {
		if (!small && wide) widen();
	}
</script>

<div class={['panels min-w-0', { small, covered: overview }]} style:--editor-bar="{bar}px" data-pin-active={pinActive ? true : undefined}>
	<!-- 접을 때 높이가 달라지는 본문을 다시 관찰하지 않도록 같은 폭의 머리줄을 잰다. -->
	<div bind:clientWidth={width} bind:offsetHeight={bar} data-editor-bar class={['bar sticky z-10 flex min-w-0 items-center gap-1 border-b bg-background px-3 py-2', { narrow }]}>
		<h2 class="mr-auto min-w-0 text-sm font-semibold" aria-label={title} {title}>
			{#if view?.writable && !view.peek}
				<button type="button" class="-ml-1 flex max-w-[calc(100%+var(--spacing))] items-center gap-2 rounded-md px-1 py-1 hover:bg-muted hover:text-selected"
					aria-label={title + ' · 덱 제목 변경'} title="덱 제목 변경" disabled={pinActive} onclick={rename}>
					<span class="truncate">{title}</span><Pencil class="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
				</button>
			{:else}<span class="block truncate">{title}</span>{/if}
		</h2>
		<div class="tools flex items-center gap-1">
			<Button size="icon-sm" variant="ghost" class={iconClass} aria-label="되돌리기" title={undoTitle()} disabled={pinActive || !snapshot.canUndo} onclick={() => run('undo')}>
				<Undo2 aria-hidden="true" />
			</Button>
			<Button size="icon-sm" variant="ghost" class={iconClass} aria-label="다시 실행" title={redoTitle()} disabled={pinActive || !snapshot.canRedo} onclick={() => run('redo')}>
				<Redo2 aria-hidden="true" />
			</Button>
			<Button size="icon-sm" variant={past ? 'secondary' : 'ghost'} class="ml-1 {iconClass}" aria-label="이력" title="이력"
				aria-pressed={past} data-history-open disabled={pinActive} onclick={togglePast}><RotateCcwClock aria-hidden="true" /></Button>
			{#if view && choosable}
				<DeckScreenLink {view} {actions} to="versions" segment={view.segment?.takes && view.segment.id} variant="ghost" disabled={pinActive}
					size="icon-sm" class={iconClass} aria-label="버전 고르기" title="버전 고르기" data-choose-takes>
					{#snippet icon()}<Layers aria-hidden="true" />{/snippet}
				</DeckScreenLink>
			{/if}
			{#if view && Keeper}
				<Keeper deck={view.deck} tag={(signal) => savedTag(actions, signal)} disabled={pinActive || view.readOnly || !!view.peek || !view.deck.segments.length}
					icon class={iconClass} />
			{/if}
			<Button size="icon-sm" variant="ghost" class={iconClass} aria-label="내보내기" aria-haspopup="dialog" aria-busy={savingExport || undefined}
				title={savingExport ? '저장이 끝나면 내보냅니다' : '내보내기'} disabled={pinActive || !!view?.peek}
				onclick={(event) => download(event.currentTarget)}><Download aria-hidden="true" /></Button>
			{#if !small}
				<Button variant={wide ? 'secondary' : 'ghost'} size="icon-sm" class="ml-1 {iconClass}" aria-label="넓게 보기" title={wide ? '넓게 보기 끝내기' : '넓게 보기'}
					aria-pressed={wide} disabled={pinActive || !!overview} onclick={widen}>
					{#if wide}<Minimize2 aria-hidden="true" />{:else}<Maximize2 aria-hidden="true" />{/if}
				</Button>
				<Button variant="ghost" size="icon-sm" class={iconClass} aria-label={collapsed ? '내용 펼치기' : '내용 접기'} aria-expanded={!collapsed}
					aria-controls="editor-details" disabled={pinExpanded || !!overview} title={collapsed ? '내용 펼치기' : '내용 접기'} onclick={toggle}>
					<PanelRight aria-hidden="true" />
				</Button>
			{/if}
		</div>
		<SaveStatus {snapshot} {offline} />
		{#if snapshot.savedAt && width >= 1180}
			<span class="text-xs tabular-nums text-muted-foreground" title="이 탭에서 마지막으로 저장한 시각">{new Date(snapshot.savedAt).toLocaleTimeString('ko-KR')}</span>
		{/if}
		<!-- 첫 버전을 만들 때 ‘버전 고르기’가 생겨도 발표 단추와 아래 슬라이드 목록이 밀리지 않게 한 줄로 묶는다. -->
		<div class={narrow ? 'order-2 flex flex-wrap items-center justify-end gap-1' : 'contents'}>
			<PresentSetup bind:this={setup} {snapshot} {actions} {pause} />
			<Button class="touch-target gap-1 px-2"
				aria-label="슬라이드 쇼 · 여기부터 (새 탭)" title="이 장면부터 발표 (새 탭) · 발표자 보기 P · 전체화면 F · 첫 넘김에 시계 시작" data-present
				disabled={!!snapshot.view?.peek || !snapshot.view?.deck.segments.length} onclick={() => run('present')}><Play aria-hidden="true" />슬라이드 쇼<span class="max-lg:hidden"> · 여기부터</span></Button>
			<Button variant="ghost" class="touch-target" size="sm" title="첫 슬라이드부터 슬라이드 쇼 시작" aria-label="처음부터 발표 (새 탭)" disabled={!!snapshot.view?.peek || !snapshot.view?.deck.segments.length}
				onclick={() => run('presentAll')}>처음부터</Button>
		</div>
	</div>

	<div class="columns min-h-0" inert={!!overview}>
		<Resizable.PaneGroup direction="horizontal" autoSaveId="deck-editor" keyboardResizeBy={2}
			onLayoutChange={arranged}>
			<Resizable.Pane id="editor-outline" bind:this={list} collapsible defaultSize={23} minSize={17} maxSize={38} class="min-w-0" order={1}
				inert={!small && wide}>
				<div class="scroll" inert={pinActive}>{@render outline(small)}</div>
			</Resizable.Pane>
			<Resizable.Handle class={handle} aria-label="슬라이드 목록 너비" aria-orientation="vertical" onkeydowncapture={press} />
			<Resizable.Pane defaultSize={49} minSize={30} class="min-w-0" order={2}>
				<div class="scroll stage">{@render stage(small)}</div>
			</Resizable.Pane>
			<Resizable.Handle class={handle} aria-label="내용 너비" aria-orientation="vertical" />
			<Resizable.Pane id="editor-details" bind:this={pane} collapsible defaultSize={28} minSize={23} maxSize={48}
				order={3} class="min-w-0" inert={!small && collapsed}>
				<!-- 핀의 영역을 고르는 동안에는 안의 칸이 모두 잠긴다. 스크롤만 남으면 키보드로 닿을 수 없는 영역이 된다. -->
				<div class="scroll" data-editor-details data-editor-stacked={small || undefined} inert={pinActive && !pinExpanded}>{@render details()}</div>
			</Resizable.Pane>
		</Resizable.PaneGroup>
	</div>
	{#if overview}<div class="overview min-h-0 min-w-0 bg-background">{@render overview(small)}</div>{/if}
</div>

<style>
	.panels {
		display: grid;
		height: calc(100dvh - var(--spacing-bar));
		grid-template-rows: auto minmax(0, 1fr);
		grid-template-columns: minmax(0, 1fr);
	}
	.bar { top: var(--spacing-bar); flex-wrap: wrap; }
	.bar h2 { flex: 1 1 0; }
	/* 좁으면 제목 줄을 끊고 도구와 발표 단추를 오른쪽에 모은다. 휴대폰처럼 둘이 한 줄에 들지 않으면 발표 단추가 다시 내려간다. */
	.narrow { justify-content: flex-end; row-gap: 0; padding-bottom: var(--spacing); }
	.narrow::before { content: ''; order: 1; flex-basis: 100%; }
	.narrow .tools { order: 1; }
	.narrow .tools, .narrow .tools ~ .order-2 { margin-block: var(--spacing); }
	/* 칸 속의 숨긴 선택 상자(position: absolute)가 문서 높이를 늘리면, 칸으로 갈 때 페이지까지 밀린다. */
	.scroll { position: relative; height: 100%; overflow: auto; }
	/* 무대가 칸의 남은 높이를 채워, 슬라이드가 그 안에 다 들어온다. */
	.stage { display: flex; flex-direction: column; }
	.columns, .overview { grid-area: 2 / 1; }
	.covered .columns { isolation: isolate; overflow: hidden; }
	.overview { z-index: 1; }
	/* 작은 폭에서도 같은 칸과 iframe을 그대로 쓴다. 크기를 바꾸며 쓰던 글과 초점이 남는다. */
	.small:not(.covered) { display: block; height: auto; }
	.small .columns :global([data-pane-group]) {
		display: grid !important;
		grid-template-columns: minmax(0, 1fr);
		overflow: visible !important;
		height: auto !important;
	}
	.small .columns :global([data-pane]) { overflow: visible !important; }
	.small .columns :global([data-pane-resizer]) { display: none; }
	.small .columns :global([data-pane]:first-child) { order: 1; }
	.small .scroll { display: block; height: auto; overflow: visible; }
	/* 쌓이면 목록 아래의 줄들이 화면의 맨 아래다. 알림이 그 줄을 가리지 않게, 줄의 높이(SegmentList의 --list-foot)만큼 올린다. 여러 장을
	   고르거나 안내가 접혀 줄이 높아지면 따라 오른다. 대화 상자가 열려 있으면 그 줄을 누를 일이 없고 창의 단추를 덮게 되므로 올리지 않는다. */
	:global(body:not(:has([data-slot='dialog-overlay']))):has(.small) :global([data-sonner-toaster][data-y-position='bottom']) {
		margin-bottom: max(0px, anchor-size(--list-foot height, 0px) - var(--spacing) * 2);
	}
</style>
