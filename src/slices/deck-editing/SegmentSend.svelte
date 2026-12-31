<!-- 고른 구간을 같은 작업 공간의 다른 덱으로 보내는 창과, 보낸 뒤의 알림. 편집기가 떠 있는 동안 하나만 둔다. -->
<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import X from '@lucide/svelte/icons/x';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { showFailure } from '$hub-ui/parts/failure-toast.ts';
	import { hideResult, showResult, showWorking } from '$hub-ui/parts/result-toast.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { STEADY } from '$hub-ui/parts/dialog/index.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import Choice from './Choice.svelte';
	import { copiedSections } from './sections.client.ts';
	import { ratioName } from './deck-ratio.client.ts';
	import { partlyChosen } from './editor-clipboard.client.ts';
	import type { EditorPart } from './editor.client.ts';
	import InspectorChoice from './InspectorChoice.svelte';
	import type { DeckSaveState } from './save.client.ts';
	import { matchesSearch } from './segment-list.client.ts';
	import { keptCount } from './takes.client.ts';
	import { themedShot } from './take-view.client.ts';
	import ThemedSlides from './ThemedSlides.svelte';
	import {
		CHOSEN_CHANGED, clearReceived, currentDeck, deckChoices, openReceiver, placeOf, placesIn, RECEIVER_CHANGED, sendSegments, undoSent,
		type DeckChoice, type Receiver, type SendWay, type Sent, type UndoResult
	} from './segment-send.client.ts';

	let { view, actions, save, requests, closed }: EditorPart & {
		save: DeckSaveState;
		/** 그 구간들을 가리키는 열린 요청의 수 */
		requests(segments: readonly string[]): number;
		/** 창이 닫혔다. moved면 고른 구간이 이 덱에서 빠졌다 */
		closed(moved: boolean): void;
	} = $props();
	const uid = $props.id();
	const life = new AbortController();

	let shown = $state(false);
	let way = $state<SendWay>('copy');
	/** 창을 열 때 고른 구간. 덱 차례다 */
	let ids = $state.raw<string[]>([]);
	let decks = $state.raw<DeckChoice[] | null | 'failed'>(null);
	let filter = $state('');
	let to = $state<string | null>(null);
	let receiver = $state.raw<Receiver | null>(null);
	let opening = $state(false);
	let place = $state('last');
	let redraw = $state(false);
	let busy = $state(false);
	let issue = $state('');
	let moved = false;
	let turn = new AbortController();

	const word = $derived(way === 'move' ? '이동' : '복사');
	const listed = $derived(Array.isArray(decks) ? decks : []);
	/** 고른 덱은 검색에 맞지 않아도 남긴다. 보이지 않는 덱으로 보내지 않는다. */
	const rows = $derived(listed.filter((deck) => deck.id === to || matchesSearch(filter, deck.title, deck.id)));
	const twins = $derived(new Set(listed.map(({ title }) => title).filter((title, index, all) => all.indexOf(title) !== index)));
	const target = $derived(receiver?.deck ?? listed.find((deck) => deck.id === to));
	const places = $derived(receiver ? placesIn({ deck: receiver.deck, generation: view.generation }) : []);
	/** 창을 연 뒤에 지난 판이 나타나도 보내는 것은 지금 판의 구간이다. */
	const now = $derived(currentDeck(view));
	/** 이 덱의 비율로 만든 구간만 새로 적을 비율이 있다. 전부터 비율이 적힌 구간은 맞춤까지 그대로 간다. */
	const reshaped = $derived(!!target && target.canvas.h !== now.canvas.h &&
		now.segments.some((row) => ids.includes(row.id) && !row.canvas));
	const letters = $derived(!!receiver && JSON.stringify(receiver.deck.type ?? null) !== JSON.stringify(now.type ?? null));
	const asked = $derived(way === 'move' ? requests(ids) : 0);
	const linked = $derived(partlyChosen(now, ids).length);
	/** 고른 구간이 갖고 있는, 쓰지 않는 버전의 수 */
	const spare = $derived(keptCount(now.segments.filter(({ id }) => ids.includes(id))));
	/** 창이 닫히는 동안에도 내용은 그려져 있고, 옮긴 구간은 이 덱에 없는 것이 맞다. */
	const gone = $derived(shown && !busy && !ids.every((id) => now.segments.some((row) => row.id === id)));
	const ready = $derived(!!receiver && !gone && places.some(({ value }) => value === place));
	const message = $derived(gone ? CHOSEN_CHANGED : issue);

	const touch = '[@media(hover:none)]:h-11';

	export function open(next: SendWay) {
		way = next;
		ids = actions.current().chosen;
		if (!ids.length) return;
		filter = issue = '';
		to = receiver = null;
		redraw = moved = false;
		shown = true;
		void readDecks();
	}

	/** 앞에 읽던 것을 거두고 새로 읽는 동안 쓸 신호다. */
	function next() {
		turn.abort();
		turn = new AbortController();
		return AbortSignal.any([turn.signal, life.signal]);
	}

	async function readDecks() {
		const signal = next();
		decks = null;
		const { deck: { id }, workspace } = actions.current();
		const read = await deckChoices({ id, workspace }, signal);
		if (!signal.aborted) decks = read ?? 'failed';
	}

	async function choose(id: string) {
		const signal = next();
		to = id;
		receiver = null;
		issue = '';
		place = 'last';
		opening = true;
		const { workspace, generation } = actions.current();
		const read = await openReceiver({ id, workspace }, generation.sceneMetas, signal);
		if (signal.aborted) return;
		opening = false;
		if (read.ok) receiver = read.receiver;
		else issue = read.message;
	}

	function close() {
		turn.abort();
		opening = false;
		shown = false;
	}

	async function send() {
		if (!shown || !receiver || !ready || busy) return;
		// 알림은 창에서 다른 덱을 고르거나 편집기를 떠난 뒤에도 남으므로, 보낸 덱을 여기서 잡아 둔다.
		const { id, title } = receiver.deck;
		const verb = word;
		issue = '';
		busy = true;
		const result = await sendSegments(actions, { way, ids, receiver, place: placeOf(place), redraw: reshaped && redraw }, life.signal);
		busy = false;
		// 떠난 뒤에는 까닭을 적을 창이 없다.
		if (life.signal.aborted && result.state !== 'sent' && result.state !== 'unclear') {
			const why = result.state === 'stale' ? '받는 덱이 그 사이 바뀌었습니다.' :
				result.state === 'blocked' ? '이 덱을 저장하지 못했습니다.' : result.message;
			showFailure(`「${title}」 덱으로 ${verb}하지 못했습니다. ${why}`, () => openDeck(id), '덱 열기');
			return;
		}
		switch (result.state) {
			case 'sent':
				moved = way === 'move';
				close();
				announce(result.sent);
				return;
			case 'stale':
				receiver = result.receiver;
				if (!places.some(({ value }) => value === place)) place = '';
				issue = RECEIVER_CHANGED;
				return;
			case 'blocked':
				issue = (way === 'move' ? '이 덱을 저장하지 못해 이동하지 않았습니다. ' : '새로 넣은 그림이나 영상을 저장하지 못해 복사하지 않았습니다. ') +
					(save.error ?? save.hold ?? (save.conflict === null ? '잠시 뒤 다시 누르세요.' : '다른 곳에서 바뀐 내용을 먼저 확인하세요.'));
				return;
			case 'failed':
				issue = result.message;
				return;
			case 'gone':
				close();
				actions.notify(result.message);
				return;
			case 'unclear':
				close();
				showFailure(result.message, () => openDeck(id), '덱 열기');
		}
	}

	function openDeck(id: string, segment?: string) {
		const search: '' | `?${string}` = segment ? `?${new URLSearchParams({ segment, beat: '0' })}` : '';
		const { workspace } = actions.current();
		void goto(workspace === undefined ? resolve(`/(hub)/(live)/decks/[id]/edit${search}`, { id }) :
			resolve(`/(hub)/w/[name]/decks/[id]/edit${search}`, { name: workspace, id }));
	}

	/** 이 덱에서 옮긴 것들. back은 옮긴 구간이 이 덱에 모두 돌아와 있는 것이다. */
	type Move = { sent: Sent; notice: string; back: boolean };
	let moves: Move[] = [];
	let serial = 0;

	function announce(sent: Sent, notice = `deck-send:${uid}:${++serial}`) {
		const move = { sent, notice, back: false };
		// 떠난 편집기에는 되돌려 넣을 수 없다. 복사는 받는 덱만 되돌리므로 떠나도 된다.
		const kept = sent.undoable && (sent.way === 'copy' || !life.signal.aborted);
		if (sent.way === 'move' && !life.signal.aborted) moves.push(move);
		showResult(`슬라이드 ${sent.moved.length}장을 「${sent.to.title}」 덱으로 ${sent.way === 'move' ? '이동했습니다' : '복사했습니다'}.`, {
			id: notice, action: { label: '덱 열기', run: () => openDeck(sent.to.id, sent.ids[0]) },
			...(kept && { second: { label: '되돌리기', run: () => void undo(move) } })
		});
	}

	/** 되돌리거나 지운 결과. 누른 알림은 누르는 순간 걷히므로 새 알림으로 잇는다. */
	async function follow(move: Move, working: string, done: string, run: () => Promise<UndoResult>) {
		const { sent } = move;
		const notice = move.notice + ':after';
		const look = { label: '덱 열기', run: () => openDeck(sent.to.id) };
		moves = moves.filter((item) => item !== move);
		showWorking(notice, working);
		const result = await run();
		hideResult(notice);
		if (result.state === 'done') {
			showResult(done, { id: notice + ':done' });
			return;
		}
		if (sent.way === 'move' && !life.signal.aborted && result.state !== 'unclear') moves.push(move);
		if (result.state === 'unclear') showFailure(result.message, look.run, look.label);
		else if (result.state === 'failed') showFailure(result.message, () => void follow(move, working, done, run));
		else {
			showResult(result.state === 'reset' ? '그사이 슬라이드를 새로 그려 되돌리지 못했습니다. 두 덱은 그대로입니다.' :
				'그 뒤에 고친 내용이 있어 되돌리지 않았습니다.', { action: look });
		}
	}

	const undo = (move: Move) => follow(move, '되돌리는 중입니다.', '되돌렸습니다.', () => undoSent(actions, move.sent));

	/** 옮긴 구간이 이 덱에 돌아오거나 다시 빠질 때마다 받는 덱에 남은 것을 알린다. 다시 실행으로 빠졌으면 알림을 걷는다. */
	$effect(() => {
		const here = new Set(currentDeck(view).segments.map(({ id }) => id));
		untrack(() => {
			for (const move of moves) {
				const back = move.sent.moved.every((id) => here.has(id));
				if (back === move.back) continue;
				move.back = back;
				hideResult(move.notice);
				const { op, ids: [first], to: { id, title } } = move.sent;
				if (back) {
					showResult(`되돌린 슬라이드가 「${title}」 덱에도 남아 있습니다.`, { id: move.notice, action: {
						label: '받는 덱에서 삭제',
						run: () => void follow(move, '받는 덱에서 삭제하는 중입니다.', `「${title}」 덱에서 삭제했습니다.`, () => clearReceived(actions, move.sent))
					} });
				} else if (op && !actions.stands(op)) {
					// 다시 실행이 아니라 새로 지우거나 옮긴 것이다. 받는 덱의 사본이 하나뿐일 수 있어 지우는 단추는 주지 않는다.
					showResult(`「${title}」 덱에 보낸 슬라이드가 남아 있습니다.`, { id: move.notice, action: { label: '덱 열기', run: () => openDeck(id, first) } });
				}
			}
		});
	});

	onDestroy(() => {
		life.abort();
		for (const { notice } of moves) hideResult(notice);
	});
</script>

<Dialog.Root bind:open={() => shown, (next) => { if (!next && !busy) close(); }}>
	<Dialog.Content class="{STEADY} grid grid-rows-[auto_minmax(0,1fr)_auto] gap-4 sm:max-w-md" showCloseButton={false} data-send-dialog aria-busy={busy}
		onCloseAutoFocus={(event) => { event.preventDefault(); closed(moved); }}>
		<Dialog.Header>
			<Dialog.Title>슬라이드 {ids.length}장을 다른 덱으로 보내기</Dialog.Title>
		</Dialog.Header>
		<div class="-mx-1 grid content-start gap-3 overflow-y-auto px-1 text-xs">
			<ToggleGroup.Root type="single" variant="outline" class="w-full" aria-label="보내는 방법" disabled={busy}
				bind:value={() => way, (next) => { if (next === 'copy' || next === 'move') { way = next; issue = ''; } }}>
				<Choice value="copy">복사</Choice>
				<Choice value="move" disabled={view.readOnly}>이동</Choice>
			</ToggleGroup.Root>
			<div class="grid gap-1.5">
				<Input type="search" class={touch} aria-label="덱 검색" placeholder="덱 검색" disabled={busy} bind:value={filter} />
				<!-- 덱이 오거나 검색해 줄이 바뀌어도 아래의 단추가 밀리지 않게 높이를 하나로 둔다. -->
				<div class="h-52 overflow-y-auto rounded-md border" role="radiogroup" aria-label="받는 덱">
					{#each rows as deck (deck.id)}
						<label class="flex min-h-10 cursor-pointer items-center gap-2 border-b px-2.5 py-1.5 last:border-b-0 hover:bg-accent has-checked:bg-accent has-checked:font-semibold [@media(hover:none)]:min-h-11">
							<input type="radio" name={uid + '-deck'} value={deck.id} checked={to === deck.id} disabled={busy}
								onchange={() => void choose(deck.id)} class="accent-primary" />
							<span class="min-w-0 flex-1 truncate" title={deck.title + ' · ' + deck.id}>{deck.title}{#if twins.has(deck.title)}<span class="ml-1.5 text-2xs font-normal text-muted-foreground">{deck.id}</span>{/if}</span>
							<span class="shrink-0 text-2xs font-normal tabular-nums text-muted-foreground">{#if receiver?.deck.id === deck.id}{ratioName(receiver.deck.canvas)} · 슬라이드 {receiver.deck.segments.length}장{:else}{ratioName(deck.canvas)} · 슬라이드 {deck.segmentCount}장{/if}</span>
						</label>
					{:else}
						<p class="p-3 text-muted-foreground" role="status">
							{decks === null ? '덱 목록을 읽는 중입니다.' : decks === 'failed' ? '덱 목록을 읽지 못했습니다.' :
								decks.length ? '맞는 덱이 없습니다.' : '보낼 수 있는 다른 덱이 없습니다.'}
							{#if decks === 'failed'}<Button variant="outline" size="sm" class="ml-1 {touch}" onclick={() => void readDecks()}>다시 읽기</Button>{/if}
						</p>
					{/each}
				</div>
			</div>
			{#if to}
				<div data-send-place>
					<InspectorChoice label="넣을 위치" disabled={busy || !receiver} options={receiver ? places : [{ value: 'last', label: '맨 뒤' }]}
						value={place} fallback="위치를 고르세요" choose={(next) => { place = next; issue = ''; return ''; }} />
					{#if receiver?.deck.sections}<p class="mt-1 text-xs wrap-anywhere">{copiedSections(receiver.deck, now.segments.filter((row) => ids.includes(row.id)))}</p>{/if}
				</div>
			{/if}
			{#if target && reshaped}
				<div class="grid gap-1" data-send-fit>
					<span class="font-medium">받는 덱은 {ratioName(target.canvas)}입니다</span>
					<ToggleGroup.Root type="single" variant="outline" class="w-full" aria-label="비율이 다른 슬라이드" disabled={busy}
						bind:value={() => redraw ? 'redraw' : 'keep', (next) => { if (next) redraw = next === 'redraw'; }}>
						<Choice value="keep">모양 그대로</Choice>
						<Choice value="redraw">다시 그리기</Choice>
					</ToggleGroup.Root>
				</div>
			{/if}
			{#if target}
				{#if target.theme !== now.theme}<p class="text-muted-foreground">글꼴과 색은 받는 덱의 테마({target.theme})로 바뀝니다.</p>{/if}
				<!-- 받는 덱의 언어는 덱을 읽어야 안다. 그 전에는 그림 자리만 둔다. -->
				<ThemedSlides theme={target.theme} language={receiver?.deck.language} workspace={view.workspace} slides={now.segments.filter(({ id }) => ids.includes(id)).map((segment) => ({
					key: segment.id, theme: now.theme, language: now.language, canvas: now.canvas,
					shot: (theme, lang) => receiver && themedShot({ deck: now, generation: view.generation, stored: view.stored, workspace: view.workspace }, segment, theme, lang)
				}))} />
			{/if}
			{#if asked}<p class="text-muted-foreground">열린 요청 {asked}건은 원래 덱에 남습니다.</p>{/if}
			{#if linked}<p class="text-muted-foreground">이어진 슬라이드 {linked}장 가운데 일부입니다.</p>{/if}
			{#if spare}<p class="text-muted-foreground" data-send-spare>쓰는 버전만 갑니다. 쓰지 않는 버전 {spare}개는 {way === 'move' ? '삭제되고, 되돌리면 함께 돌아옵니다' : '이 덱에 남습니다'}.</p>{/if}
			<!-- 받는 덱을 다 읽어야 아는 글이라 한 줄을 비워 둔다. 끼워 넣으면 아래의 단추가 밀린다. -->
			{#if receiver || opening}<p class="min-h-[1lh] text-muted-foreground" data-send-letters>{letters ? '글자 크기, 글꼴, 굵기는 받는 덱을 따릅니다.' : ''}</p>{/if}
			{#if message}<p role="alert" class="break-words text-destructive">{message}</p>{/if}
			{#if to && !receiver && !opening}
				<Button variant="outline" size="sm" class="justify-self-start {touch}" onclick={() => { if (to) void choose(to); }}>받는 덱 다시 읽기</Button>
			{/if}
		</div>
		<Dialog.Footer>
			<Button variant="outline" class={touch} disabled={busy} onclick={close}>취소</Button>
			<!-- 끄면 초점을 잃으므로 보내는 동안에도 켜 둔다. 다시 눌러도 받지 않는다. -->
			<Button class={touch} disabled={!ready && !busy} aria-disabled={busy || undefined} onclick={send}>{busy ? word + ' 중' : word}</Button>
		</Dialog.Footer>
		<Button variant="ghost" size="icon-sm" class="absolute top-2 right-2 [@media(hover:none)]:top-0.5 [@media(hover:none)]:right-0.5 [@media(hover:none)]:size-11" aria-label="닫기" disabled={busy} onclick={close}><X aria-hidden="true" /></Button>
	</Dialog.Content>
</Dialog.Root>
