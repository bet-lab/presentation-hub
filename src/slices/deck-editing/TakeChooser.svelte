<!-- 버전이 있는 슬라이드를 모아 견주고 고르는 화면. 저장과 되돌리기는 편집 화면과 같은 이력을 쓴다. -->
<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import X from '@lucide/svelte/icons/x';
	import Redo2 from '@lucide/svelte/icons/redo-2';
	import Undo2 from '@lucide/svelte/icons/undo-2';
	import { hideResult, showResult } from '$hub-ui/parts/result-toast.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import { chooserAddress } from './chooser-address.svelte.ts';
	import { chooserKey } from './chooser-keys.client.ts';
	import DeckScreenLink from './DeckScreenLink.svelte';
	import { editorFinals } from './editor-finals.svelte.ts';
	import { openEditorTab } from './editor-tab.svelte.ts';
	import { redoTitle, undoTitle } from './editor-clipboard.client.ts';
	import { savedTag, type EditorProps } from './editor.client.ts';
	import EditorConflict from './EditorConflict.svelte';
	import type { EditJson } from './edit.client.ts';
	import type { DeckJson } from './format.wire.ts';
	import type { DeckSaveState } from './save.client.ts';
	import SaveStatus from './SaveStatus.svelte';
	import { createTakePlayback } from './take-playback.svelte.ts';
	import { createTakeMarks } from './take-marks.svelte.ts';
	import { removeAll } from './take-removal.client.ts';
	import { partnerText, switchTake } from './take-view.client.ts';
	import TakeBoard from './TakeBoard.svelte';
	import TakeFilms from './TakeFilms.svelte';
	import TakeRemovalBar from './TakeRemovalBar.svelte';
	import TakeRemovalNote from './TakeRemovalNote.svelte';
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
	let undo = $state<HTMLElement | null>(null);
	let board = $state<ReturnType<typeof TakeBoard>>();
	const mode = $derived(address.get('view') === 'big' ? 'big' : address.get('view') === 'all' ? 'all' : 'side');
	/** 전체에서 움직여 보는 슬라이드 */
	let live = $state<string | null>(null);
	const play = createTakePlayback({
		view: () => view, at: () => (mode === 'all' ? live : null) ?? address.get('segment'), big: () => mode === 'big',
		passed: () => films?.[play.used ? 'wake' : 'hush']()
	});
	const together = $derived(view && play.row ? partnerText(view.deck, play.row.segment) : '');

	const marks = createTakeMarks({ view: () => view, key: `hub-take-marks ${untrack(() => JSON.stringify([props.workspace ?? null, props.id]))}` });
	const marked = $derived(!!marks.plan?.gone.length);
	/** 주소가 가리키는 슬라이드. 버전이 없는 슬라이드면 가까운 것이다 */
	const here = $derived((mode === 'all' ? play.near(address.get('segment')) : play.row)?.id);
	// 전체를 떠나거나 그 슬라이드가 목록에서 빠지면 움직여 보기도 끝난다.
	$effect.pre(() => {
		if (live !== null && (mode !== 'all' || !play.rows.some(({ id }) => id === live))) live = null;
	});

	const settle = (id: string) => address.set('segment', id, { shallow: true });
	function choose(id: string | null) {
		if (id === null) return;
		if (id !== address.get('segment')) void settle(id);
		board?.show(id);
	}
	async function setView(value: string) {
		if (here && here !== address.get('segment')) await settle(here);
		await address.set('view', value === 'side' ? null : value, { shallow: true });
	}

	/** 그 버전을 크게 본다 */
	async function lookAt(segment: string, take: string) {
		await settle(segment);
		await setView('big');
		play.look(take);
	}

	function watch(segment: string | null) {
		live = segment;
		if (segment !== null) void tick().then(play.play);
	}

	const TOLD = 'take-removal';
	/** 알림이 사라지는 동안 눌러도 그 삭제만 되돌린다 */
	function takeBack(op: EditJson) {
		if (actions.takeBack(op)) play.look(null);
		// 누른 알림은 닫히는 중이라, 같은 이름으로 띄우면 함께 사라진다.
		else showResult('그 뒤에 덱이 바뀌어 되돌리지 않았습니다.', { id: TOLD + '-late' });
	}
	/** 방금 삭제한 덱. 그 뒤에 덱이 바뀌면 되돌릴 것이 마지막 편집이 아니므로 알림을 걷는다 */
	let swept = $state.raw<DeckJson | null>(null);
	$effect(() => {
		if (!swept || view?.deck === swept) return;
		swept = null;
		hideResult(TOLD);
	});
	onDestroy(() => hideResult(TOLD));

	function removeMarked(event: MouseEvent) {
		const { plan } = marks;
		if (!plan || !view) return;
		const { gone, alone } = plan;
		// 누른 단추는 꺼지거나 줄과 함께 사라진다. 키로 눌렀으면 이어서 되돌릴 수 있는 자리로, 마우스면 방향키를 받는 무대로 옮긴다.
		const { detail, currentTarget: pressed } = event;
		const settleFocus = () => {
			// 장면의 커밋을 묻는 동안 다른 곳으로 옮겼으면 그대로 둔다.
			const now = document.activeElement;
			if (now === document.body || now === pressed) (detail === 0 ? undo : stage)?.focus({ preventScroll: true });
		};
		removeAll({ view, actions }, plan, {
			done(op) {
				void tick().then(settleFocus);
				swept = actions.current().deck;
				showResult(`버전 ${gone.length}개를 삭제했습니다.${alone ? ` 하나만 남은 슬라이드 ${alone}장은 이 화면에서 빠졌습니다.` : ''}`, {
					id: TOLD, action: { label: '되돌리기', run: () => takeBack(op) }
				});
			},
			stale: () => showResult('그사이 덱이 바뀌어 삭제하지 않았습니다. 고른 버전을 다시 확인하세요.', { id: TOLD })
		});
	}

	const use = (take: string, segment = play.row?.id) => switchTake({ view: actions.current(), actions }, take, segment, session.saving.settle);

	function slide(by: 1 | -1) {
		const next = play.rows[play.rows.findIndex(({ id }) => id === here) + by];
		if (next) choose(next.id);
	}

	const onkeydown = (event: KeyboardEvent) => {
		chooserKey(event, {
			big: play.big, full: play.full, run: tab.run, slide,
			// 전체에서는 움직여 보는 슬라이드가 있을 때만 단계를 넘긴다.
			move: (by) => { if (mode !== 'all' || live !== null) play.move(by); },
			// 앞에 누른 단추에 초점이 남으면 Enter가 보고 있는 버전을 쓰지 않고 그 단추를 다시 누른다.
			flip: (by) => { play.flip(by); films?.rest(); films?.wake(); },
			use: () => films?.useSeen(),
			open: () => void films?.open(), close: () => films?.close()
		});
	};
</script>

<svelte:window {onkeydown} />
<svelte:head><title>{view?.deck.title ?? props.id} · 버전 고르기</title></svelte:head>

{#snippet notices(save: DeckSaveState)}
	<div class="notes">
		<EditorConflict {save} {session} offline={tab.offline} />
		{#if tab.notice}
			<div class="flex items-start gap-2 rounded-md bg-muted p-2">
				<p role="status" class="min-w-0 grow text-warning [@media(hover:none)]:py-1">{tab.notice}</p>
				<Button aria-label="안내 닫기" variant="ghost" size="icon-sm" class="[@media(hover:none)]:-m-2 [@media(hover:none)]:size-11" onclick={tab.dismiss}><X aria-hidden="true" /></Button>
			</div>
		{/if}
	</div>
{/snippet}

<div class="version-space">
{#if snapshot && view}
	<div class="chooser" data-take-chooser={view.deck.id}>
		<div class="bar flex min-w-0 items-center gap-1 border-b bg-background px-3 py-2">
			<DeckScreenLink {view} {actions} to="edit" segment={play.row?.id} variant="outline">덱 편집으로</DeckScreenLink>
			<h2 class="mr-auto min-w-0 truncate text-sm font-semibold" title={view.deck.title}>{view.deck.title}</h2>
			{#if play.row}
				<!-- 마우스로 고른 뒤에는 무대가 방향키를 받는다. -->
				<ToggleGroup.Root type="single" variant="outline" size="sm" class="mr-1" value={mode} aria-label="보는 방법"
					onValueChange={(value) => { if (value) void setView(value); }} onclick={(event: MouseEvent) => { if (event.detail) stage?.focus({ preventScroll: true }); }}>
					<ToggleGroup.Item value="all">전체</ToggleGroup.Item>
					<ToggleGroup.Item value="side">나란히</ToggleGroup.Item>
					<ToggleGroup.Item value="big">크게</ToggleGroup.Item>
				</ToggleGroup.Root>
			{/if}
			<Button bind:ref={undo} size="icon" variant="ghost" aria-label="되돌리기" title={undoTitle()} disabled={!snapshot.canUndo} onclick={() => tab.run('undo')}><Undo2 aria-hidden="true" /></Button>
			<Button size="icon" variant="ghost" aria-label="다시 실행" title={redoTitle()} disabled={!snapshot.canRedo} onclick={() => tab.run('redo')}><Redo2 aria-hidden="true" /></Button>
			<SaveStatus {snapshot} offline={tab.offline} />
			{#if Keeper}<Keeper deck={view.deck} tag={(signal) => savedTag(actions, signal)} disabled={view.readOnly} variant="outline" />{/if}
		</div>
		{#if play.row}
			<TakeSlides {view} rows={play.rows} now={here} {marks} {choose} />
			<section bind:this={stage} tabindex="-1" class="stage bg-canvas" aria-label={play.row.title}>
				{@render notices(snapshot.save)}
				<div class="flex min-h-0 flex-col">
					{#if mode === 'all'}
						<TakeBoard bind:this={board} {view} {actions} {play} {marks} now={here ?? null} {live} use={(segment, take) => use(take, segment)}
							look={(segment, take) => void lookAt(segment, take)} seen={(id) => void settle(id)} {watch} />
					{:else}
						<TakeFilms bind:this={films} {view} {actions} {play} {marks} marking={marked} {use} left={choose} unsaved={!!snapshot.save.error || snapshot.save.conflict !== null} />
					{/if}
				</div>
				<div class="foot" class:marked={marked && mode === 'side'}>
					{#if mode !== 'all'}
						{@const row = marks.plan?.rows.get(play.row.id)}
						<TakeSteps {play} {together} openFull={() => void films?.open()} />
						<!-- 그림 위에 두면 고를 때마다 그림이 밀린다. -->
						{#if row}<div class="border-t bg-background px-3 pt-2 empty:hidden"><TakeRemovalNote {view} {row} {marks} /></div>{/if}
					{/if}
					{#if mode === 'all' || marked}<TakeRemovalBar {view} {marks} remove={removeMarked} go={choose} />{/if}
				</div>
			</section>
		{:else}
			<!-- 마지막 버전을 삭제한 저장이 막혀도 여기서 푼다. -->
			<div class="empty">
				{@render notices(snapshot.save)}
				<p class="p-page text-muted-foreground">버전이 있는 슬라이드가 없습니다.</p>
			</div>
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
</div>

<style>
	.version-space { container: versions / inline-size; }
	.chooser { display: grid; height: calc(100dvh - var(--spacing-bar)); grid-template-columns: 19rem minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
	.bar, .empty { grid-column: 1 / -1; }
	.stage { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; min-width: 0; min-height: 0; }
	.stage:focus { outline: none; }
	.notes:has(> *) { padding: 0.75rem 1.25rem 0; }
	/* 삭제 안내가 여러 줄이어도 알림이 아래 단추를 가리지 않게 한다. */
	.foot { anchor-name: --take-foot; }
	:global(body:not(:has([data-slot='dialog-overlay']))):has(.foot) :global([data-sonner-toaster][data-y-position='bottom']) {
		margin-bottom: max(0px, anchor-size(--take-foot height, 0px) - var(--spacing) * 2);
	}
	@container versions (width < 57rem) {
		.chooser { grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto minmax(0, 1fr); }
	}
	@media (max-width: 46rem) {
		.foot { position: sticky; bottom: 0; }
		/* 고르는 동안에는 그림에 자리를 준다. */
		.foot.marked :global(.steps) { display: none; }
		.chooser { height: auto; min-height: calc(100dvh - var(--spacing-bar)); }
	}
	@media (max-width: 30rem) {
		.bar { flex-wrap: wrap; }
		.bar h2 { flex-basis: 100%; }
	}
</style>
