<!-- 버전이 있는 슬라이드를 모아 견주고 고르는 화면. 저장과 되돌리기는 편집 화면과 같은 이력을 쓴다. -->
<script lang="ts">
	import X from '@lucide/svelte/icons/x';
	import Redo2 from '@lucide/svelte/icons/redo-2';
	import Undo2 from '@lucide/svelte/icons/undo-2';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import { chooserAddress } from './chooser-address.svelte.ts';
	import { chooserKey } from './chooser-keys.client.ts';
	import DeckScreenLink from './DeckScreenLink.svelte';
	import { editorFinals } from './editor-finals.svelte.ts';
	import { openEditorTab } from './editor-tab.svelte.ts';
	import { savedTag, type EditorProps } from './editor.client.ts';
	import EditorConflict from './EditorConflict.svelte';
	import SaveStatus from './SaveStatus.svelte';
	import { createTakePlayback } from './take-playback.svelte.ts';
	import { partnerText, switchTake } from './take-view.client.ts';
	import TakeFilms from './TakeFilms.svelte';
	import TakeSlides from './TakeSlides.svelte';
	import TakeSteps from './TakeSteps.svelte';

	let props: EditorProps = $props();
	const address = chooserAddress();
	const Keeper = editorFinals();
	// 주소의 구간은 이 화면이 읽는다. 편집 화면의 선택과 무대는 쓰지 않는다.
	const tab = openEditorTab(() => ({ ...props, position: null, onposition: () => undefined }), {
		root: () => undefined, locked: () => false, focus: () => undefined, insert: () => undefined, addBeat: () => undefined, leave: () => undefined,
		// 되돌린 것이 보이도록 쓰는 버전으로 돌아온다.
		stepped() {
			play.look(null);
			films?.wake();
		}
	});
	const { session } = tab;
	const { actions } = session;
	const snapshot = $derived(tab.snapshot);
	const view = $derived(snapshot?.view ?? null);
	let films = $state<ReturnType<typeof TakeFilms>>();
	let stage = $state<HTMLElement>();
	const play = createTakePlayback({
		view: () => view, at: () => address.get('segment'), big: () => address.get('view') === 'big',
		passed: () => films?.[play.used ? 'wake' : 'hush']()
	});
	const together = $derived(view && play.row ? partnerText(view.deck, play.row.segment) : '');

	const choose = (id: string | null) => { if (id !== null && id !== address.get('segment')) void address.set('segment', id, { shallow: true }); };
	const setView = (value: string) => address.set('view', value === 'big' ? 'big' : null, { shallow: true });

	// 이 화면에서는 저장하지 않고 넘겨 본 뒤에 고른다. 고른 것은 더 기다리지 않고 저장한다.
	const use = (take: string) => switchTake({ view: actions.current(), actions }, take, play.row?.id, session.saving.settle);

	function slide(by: 1 | -1) {
		const next = play.rows[play.rows.findIndex(({ id }) => id === play.row?.id) + by];
		if (next) choose(next.id);
	}

	const onkeydown = (event: KeyboardEvent) => {
		chooserKey(event, {
			big: play.big, full: play.full, run: tab.run, slide, move: play.move,
			// 앞에 누른 단추에 초점이 남으면 Enter가 보고 있는 버전을 쓰지 않고 그 단추를 다시 누른다.
			flip: (by) => { play.flip(by); films?.rest(); films?.wake(); },
			use: () => films?.useSeen(),
			open: () => void films?.open(), close: () => films?.close()
		});
	};
</script>

<svelte:window {onkeydown} />
<svelte:head><title>{view?.deck.title ?? props.id} · 버전 고르기</title></svelte:head>

{#if snapshot && view}
	<div class="chooser" data-take-chooser={view.deck.id}>
		<div class="bar flex min-w-0 items-center gap-1 border-b bg-background px-3 py-2">
			<h2 class="mr-auto min-w-0 truncate text-sm font-semibold" title={view.deck.title}>{view.deck.title}</h2>
			{#if play.row}
				<!-- 마우스로 고른 뒤에는 무대가 방향키를 받는다. -->
				<ToggleGroup.Root type="single" variant="outline" size="sm" class="mr-1" value={play.big ? 'big' : 'side'} aria-label="보는 방법"
					onValueChange={(value) => { if (value) void setView(value); }} onclick={(event: MouseEvent) => { if (event.detail) stage?.focus({ preventScroll: true }); }}>
					<ToggleGroup.Item value="side">나란히</ToggleGroup.Item>
					<ToggleGroup.Item value="big">크게</ToggleGroup.Item>
				</ToggleGroup.Root>
			{/if}
			<Button size="icon" variant="ghost" aria-label="되돌리기" title="되돌리기" disabled={!snapshot.canUndo} onclick={() => tab.run('undo')}><Undo2 aria-hidden="true" /></Button>
			<Button size="icon" variant="ghost" aria-label="다시 실행" title="다시 실행" disabled={!snapshot.canRedo} onclick={() => tab.run('redo')}><Redo2 aria-hidden="true" /></Button>
			<SaveStatus {snapshot} offline={tab.offline} />
			<DeckScreenLink {view} {actions} to="edit" segment={play.row?.id} variant="outline" class="ml-1">편집</DeckScreenLink>
			{#if Keeper}<Keeper deck={view.deck} tag={(signal) => savedTag(actions, signal)} disabled={view.readOnly} variant="outline" />{/if}
		</div>
		{#if play.row}
			<TakeSlides {view} rows={play.rows} now={play.row.id} {choose} />
			<section bind:this={stage} tabindex="-1" class="stage bg-canvas" aria-label={play.row.title}>
				<div class="notes">
					<EditorConflict save={snapshot.save} {session} offline={tab.offline} />
					{#if tab.notice}
						<div class="flex items-start gap-2 rounded-md bg-muted p-2">
							<p role="status" class="min-w-0 grow text-warning">{tab.notice}</p>
							<Button aria-label="안내 닫기" variant="ghost" size="icon-sm" onclick={tab.dismiss}><X aria-hidden="true" /></Button>
						</div>
					{/if}
				</div>
				<div class="flex min-h-0 flex-col">
					<TakeFilms bind:this={films} {view} {actions} {play} {use} left={choose} unsaved={!!snapshot.save.error || snapshot.save.conflict !== null} />
				</div>
				<TakeSteps {play} {together} openFull={() => void films?.open()} />
			</section>
		{:else}
			<p class="empty p-page text-muted-foreground">버전이 있는 슬라이드가 없습니다.</p>
		{/if}
	</div>
{:else if snapshot?.save.error}
	<div role="status" class="flex flex-wrap items-center gap-2 p-page">
		{snapshot.save.error}
		<Button variant="outline" onclick={() => void session.saving.retry()}>다시 읽기</Button>
	</div>
{:else}
	<p role="status" class="p-page text-muted-foreground">덱을 여는 중입니다.</p>
{/if}

<style>
	.chooser { display: grid; height: calc(100dvh - var(--spacing-bar)); grid-template-columns: 19rem minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
	.bar, .empty { grid-column: 1 / -1; }
	.stage { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; min-width: 0; min-height: 0; }
	.stage:focus { outline: none; }
	.notes:has(> *) { padding: 0.75rem 1.25rem 0; }
	@media (max-width: 46rem) {
		.chooser { height: auto; min-height: calc(100dvh - var(--spacing-bar)); grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto minmax(0, 1fr); }
	}
	@media (max-width: 30rem) {
		.bar { flex-wrap: wrap; }
		.bar h2 { flex-basis: 100%; }
	}
</style>
