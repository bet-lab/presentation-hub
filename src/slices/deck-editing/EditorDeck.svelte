<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { X } from '@lucide/svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import { takeArrival } from './arrival.svelte.ts';
	import { editorMedia } from './editor-media.svelte.ts';
	import { editorExport } from './editor-export.svelte.ts';
	import { editorPins } from './editor-pins.svelte.ts';
	import { openEditorTab } from './editor-tab.svelte.ts';
	import type { BoxPick, EditorProps } from './editor.client.ts';
	import { createElementTool } from './element-tool.svelte.ts';
	import EditorPanels from './EditorPanels.svelte';
	import EditorCanvas from './EditorCanvas.svelte';
	import SegmentList from './SegmentList.svelte';
	import SegmentSend from './SegmentSend.svelte';
	import TemplateInsert from './TemplateInsert.svelte';
	import SlideImport from './SlideImport.svelte';
	import Inspector from './Inspector.svelte';
	import HistoryBar from './HistoryBar.svelte';
	import HistoryPanel from './HistoryPanel.svelte';
	import KeptDrafts from './KeptDrafts.svelte';
	import LinkedMove from './LinkedMove.svelte';
	import SlideGrid, { type GridPlace } from './SlideGrid.svelte';
	import { createPictureTurns } from './picture-turns.client.ts';
	import { segmentName } from './segment-reference.client.ts';
	import { holdStrayFiles } from './stray-files.client.ts';

	let props: EditorProps = $props();
	// 첫 슬라이드를 자동으로 고를 때에도 주소가 바뀌므로 열기 전 주소를 기억한다.
	const requested = untrack(() => props.position?.segment);
	const { Composer, address, keepDrafts, openEvents } = editorPins();
	let interactive = $state(false);
	let scrubbing = $state(false);
	let layoutBusy = $state(false);
	let root = $state<HTMLElement>();
	let panels = $state<ReturnType<typeof EditorPanels>>();
	let inspector = $state<ReturnType<typeof Inspector>>();
	let list = $state<ReturnType<typeof SegmentList>>();
	let sender = $state<ReturnType<typeof SegmentSend>>();
	let importer = $state<ReturnType<typeof SlideImport>>();
	let canvas = $state<ReturnType<typeof EditorCanvas>>();
	let previewing = $state(false);
	let picked = $state.raw<BoxPick | null>(null);
	/** 이력을 열었다. 지난 판을 보는 것은 그동안뿐이다 */
	let past = $state(false);
	let mover = $state<ReturnType<typeof LinkedMove>>();
	let grid = $state<ReturnType<typeof SlideGrid>>();
	/** 전체 보기를 열었다 */
	let spread = $state(false);
	/** 전체 보기에서 보던 자리와 찾던 말. 편집하고 돌아와도 이어진다 */
	const gridPlace: GridPlace = { top: null, filter: '', current: null };
	/** 전체 보기를 열기 전의 화면 자리. 쌓인 편집기에서만 0이 아니다 */
	let away = 0;
	/** 없으면 비어 있는 덱의 슬라이드 검색으로 간다. 비어 있던 지난 판을 보는 중이면 「지금 덱 보기」로 간다. */
	function focus(id: string | null) {
		void tick().then(() => {
			if (!root?.isConnected || (actions.current().segment?.id ?? null) !== id) return;
			if (spread && id) return grid?.focusSegment(id);
			if (spread) return shrink(null);
			// 넓게 보기에서는 접힌 목록이 초점을 받지 못한다. 무대가 받는다.
			const wide = root.querySelector('#editor-outline[inert]');
			if (id && wide) root.querySelector<HTMLElement>('[data-editor-stage] [data-slot="covered-frame-cover"]')?.focus({ preventScroll: true });
			else if (id) list?.focusSegment(id);
			else root.querySelector<HTMLElement>('[data-editor-stage] [data-scene-browser] input, [data-history-bar] button')?.focus();
		});
	}
	const COVERED = '전체 보기를 닫은 뒤 그림을 붙여넣으세요.';
	const tab = openEditorTab(() => props, {
		root: () => root,
		locked: () => interactive || !!root?.querySelector('[data-pin-active]'),
		addBeat: () => canvas?.addBeat(),
		browse(step) { if (!spread) canvas?.browse(step); },
		// 전체 보기가 무대를 덮은 동안에는 보이지 않는 상자와 그림을 고치지 않는다
		stage: {
			pictures(files) {
				if (spread) actions.notify(COVERED);
				else canvas?.addPictures(files);
			},
			boxes: () => spread ? [] : canvas?.pickedBoxes() ?? [],
			busy: () => spread ? '전체 보기를 닫은 뒤' : canvas?.boxesLocked() ?? '',
			parked: () => !spread && !!canvas?.boxesParked(),
			groupBoxes: (how) => canvas?.groupBoxes(how),
			chooseBoxes: (indexes) => canvas?.chooseBoxes(indexes)
		},
		overview: () => spread && grid ? grid : null,
		fromHere: current => panels?.fromHere(current),
		insert() {
			spread = false;
			panels?.showOutline();
			void tick().then(() => list?.openInsert());
		},
		focus, leave, formats: editorMedia()
	});
	$effect(() => holdStrayFiles(() => actions.notify(spread ? '전체 보기를 닫은 뒤 파일을 놓으세요.' : view?.segment ? '파일은 슬라이드 위나 속성의 그림 칸, 영상 칸에 놓으세요.' : '그림을 넣을 슬라이드를 먼저 추가하세요.')));
	const snapshot = $derived(tab.snapshot);
	const view = $derived(snapshot?.view);
	const { session } = tab;
	const { actions } = session;
	const Exporter = editorExport();
	let exporter = $state<ReturnType<typeof Exporter>>();
	const exportFile = (restore: () => void, chosen?: readonly string[]) => exporter?.show(actions.current().deck.id, restore, chosen);
	const toSlide = () => focus(actions.current().segment?.id ?? null);
	const tool = createElementTool(actions, (index) => canvas?.chooseBoxes([index]));
	const turns = createPictureTurns(actions, {
		closed: () => spread ? COVERED : canvas?.closedToPicture() ?? '',
		ask: (path, ref, show) => canvas?.askCrop(path, ref, show) ?? false
	});
	onDestroy(turns.dispose);
	const arrival = takeArrival(() => props, tab);

	function expand() {
		session.pause();
		interactive = false;
		away = scrollY;
		spread = true;
	}

	/** 전체 보기를 닫는다. id를 주면 그 슬라이드의 편집으로, 없으면 열기 전의 자리로 간다. 덱이 비었으면 추가할 슬라이드 검색으로 간다. */
	function shrink(id: string | null) {
		spread = false;
		void tick().then(() => {
			if (id) return list?.arrive(id);
			scrollTo({ top: away, behavior: 'instant' });
			if (actions.current().segment) list?.returnToExpander();
			else focus(null);
		});
	}

	// 고를 단추가 무대에 있는 일이 생기면 무대를 보인다.
	const conflicted = $derived(snapshot?.save.conflict != null);
	$effect(() => { if (conflicted) spread = false; });

	/** 지금 판으로 돌아간다. 누르던 것이 함께 사라지므로 초점은 이력 단추가 받는다. */
	function leave() {
		session.peek(null);
		root?.querySelector<HTMLElement>('[data-history-open]')?.focus({ preventScroll: true });
	}

	function setPast(open: boolean) {
		if (open === past) return;
		past = open;
		if (open) spread = false;
		// 고른 요청과 이력은 같은 자리를 쓴다.
		if (open) void address.set('request', null, { shallow: true });
	}

	async function rename() {
		spread = false;
		panels?.showDetails();
		await tick();
		await inspector?.rename();
	}

	let arrived = false;
	$effect(() => {
		if (arrived || !inspector || !panels || !view?.writable || address.get('rename') !== '1') return;
		arrived = true;
		void address.set('rename', null, { shallow: true });
		void rename();
	});

	function closePast() {
		past = false;
		leave();
	}
</script>

<svelte:head>
	<title>{(view?.peek?.now ?? view?.deck)?.title ?? props.id} · 덱 편집</title>
</svelte:head>

{#if snapshot && view}
	<Composer {view} {address} {keepDrafts} {openEvents} save={snapshot.save} offline={tab.offline}
		busy={interactive || scrubbing || layoutBusy || tool.dragging || !!view.peek || previewing || !!tab.playing} name={(id) => segmentName(view, id)}
		select={actions.select} flush={session.saving.flush} dirty={tab.pinDirty}>
		{#snippet children(pins)}
			<div bind:this={root} class="min-w-0 scroll-mt-bar" data-deck-editor={view.deck.id}>
				<EditorPanels {exportFile} {snapshot} {actions} offline={tab.offline} run={tab.run} pause={session.pause} {rename} pinActive={pins.active} pinExpanded={pins.expanded} {past} {setPast} trips={tool.trips + tab.resumes} overview={spread ? overview : null} bind:this={panels}>
					{#snippet outline(stacked)}
						<SegmentList {exportFile} {requested} {stacked} {view} {actions} {expand} move={(request) => mover?.move(request)} send={(way) => sender?.open(way)} bring={(opener) => importer?.open(opener)} bind:this={list} />
					{/snippet}
					{#snippet stage(stacked)}
						<HistoryBar {view} {session} save={snapshot.save} offline={tab.offline} {leave} close={closePast} />
						{#if arrival.notice}<p role="status" class="bg-muted px-3 py-2 text-warning">{arrival.notice}</p>{/if}
						{#if tab.notice}
							<div class="flex items-start gap-2 bg-muted px-3 py-2">
								<p role="status" class="min-w-0 grow py-0.5 text-warning [@media(hover:none)]:py-1">{tab.notice}</p>
								<Button aria-label="안내 닫기" variant="ghost" size="icon-sm" class="[@media(hover:none)]:-m-2 [@media(hover:none)]:size-11" onclick={tab.dismiss}><X aria-hidden="true" /></Button>
							</div>
						{/if}
						{#each tab.lost as entry (entry)}
							<div role="alert" class="grid gap-1 bg-muted px-3 py-2" data-draft-lost>
								<div class="flex items-start gap-2">
									<p class="min-w-0 grow py-0.5 text-warning">{entry.label} 칸이 사라져 쓰던 글을 저장하지 못했습니다. 필요하면 옮겨 적으세요.</p>
									<Button aria-label="남긴 글 삭제" variant="ghost" size="icon-sm" onclick={() => tab.forget(entry)}><X aria-hidden="true" /></Button>
								</div>
								<Textarea readonly rows={3} class="bg-background" aria-label={'저장하지 못한 ' + entry.label} value={entry.text} />
							</div>
						{/each}
						{#if tab.leftovers.length}
							<KeptDrafts {view} rows={tab.leftovers} resume={tab.resume} discard={tab.discard} closed={() => focus(view.segment?.id ?? null)} />
						{/if}
						<EditorCanvas bind:this={canvas} playing={tab.playing} play={() => tab.run('play')} bind:previewing insert={() => list?.openInsert()} {pins} {tool} {turns} bind:interactive bind:scrubbing bind:layoutBusy {session} {view} {stacked}
							save={snapshot.save} offline={tab.offline} bring={(opener) => importer?.open(opener)} bind:picked />
					{/snippet}
					{#snippet details()}
						{#if past}
							<HistoryPanel {view} {session} save={snapshot.save} close={closePast} />
						{:else}
							<div inert={previewing} class={previewing ? 'opacity-50' : ''}><Inspector bind:this={inspector} {pins} {view} {actions} resuming={tab.resuming} regions={pins.regions} {tool} {turns} undo={() => tab.run('undo')} bind:picked /></div>
						{/if}
					{/snippet}
				</EditorPanels>
				{#snippet overview(stacked: boolean)}
					<SlideGrid {view} {actions} {stacked} place={gridPlace} move={(request) => mover?.move(request)} open={shrink} close={() => shrink(null)}
						notice={tab.notice} dismiss={tab.dismiss} bind:this={grid} />
				{/snippet}
				<Exporter bind:this={exporter} {openEvents} workspace={view.workspace} />
				<LinkedMove {actions} bind:this={mover} />
				{#if props.template}
					<TemplateInsert {view} {actions} save={snapshot.save} files={session.unsaved} template={props.template} {toSlide} />
				{/if}
				<SlideImport {view} {actions} save={snapshot.save} bind:this={importer} {toSlide} />
				<SegmentSend {view} {actions} save={snapshot.save} requests={pins.requests} bind:this={sender}
					closed={(moved) => moved ? focus(actions.current().segment?.id ?? null) : list?.returnToMenu()} />
			</div>
		{/snippet}
	</Composer>
{:else if snapshot?.save.error}
	<div role="status" class="flex flex-wrap items-center gap-2 p-page">
		{snapshot.save.error}
		<Button variant="outline" onclick={() => void session.saving.retry()}>다시 읽기</Button>
	</div>
{:else}
	<p role="status" class="p-page text-muted-foreground">덱을 여는 중입니다.</p>
{/if}
