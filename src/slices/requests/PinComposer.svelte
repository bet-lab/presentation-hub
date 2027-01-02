<script lang="ts">
	import { onMount, tick, untrack, type Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { MessageSquarePlus, MousePointerClick, SquareDashedMousePointer } from '@lucide/svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Button, buttonVariants } from '$hub-ui/ui/button/index.ts';
	import * as Menu from '$hub-ui/ui/dropdown-menu/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { listSearch, statusNames } from './list.client.ts';
	import { canOpenTarget, canUsePosition, positionNotice } from './place.client.ts';
	import { isWithdrawn, settle, withdraw } from './withdrawal.svelte.ts';
	import AskAgent from './AskAgent.svelte';
	import { canCreateRequest, createRequestClient, type KeepDrafts, type OpenEvents, type RequestClient, type RequestState } from './request.client.ts';
	import {
		atPin, pinBlock, pinIssue, pinLock, pinParts, positionOfPin, stopOf,
		type PinView, type Position, type Saving
	} from './pin.client.ts';
	import type { ObjectPick } from './object.client.ts';
	import { markName } from './object.values.ts';
	import { createPinDraft } from './pin-draft.svelte.ts';
	import { pointShortcut } from './reference-request.client.ts';
	import PinForm from './PinForm.svelte';
	import PinMenu from './PinMenu.svelte';
	import PicturePicker from './PicturePicker.svelte';
	import PinMarks from './PinMarks.svelte';
	import PinOverlay from './PinOverlay.svelte';
	import PinPlace from './PinPlace.svelte';
	import { seen } from './replies.svelte.ts';
	import TargetData from './TargetData.svelte';

	let { view, address, keepDrafts, openEvents, save, offline, busy, name, select, flush, dirty, children }: {
		view: PinView;
		address: {
			get(name: string): string | null;
			set(name: string, value: string | null, options: { shallow: boolean }): Promise<void>;
		};
		keepDrafts: KeepDrafts;
		openEvents: OpenEvents;
		save: Saving;
		offline: boolean;
		busy: boolean;
		name(segment: string): string | undefined;
		select(position: Position): void;
		flush(): Promise<void>;
		dirty(value: boolean): void;
		children: Snippet<[{
			active: boolean; canCreate: boolean; pointing: boolean; expanded: boolean; selection: string | null; regions: number; requests: (segments: readonly string[]) => number;
			side: Snippet; tools: Snippet; element: Snippet<[ObjectPick | null]>; overlay: Snippet<[HTMLIFrameElement | null]>;
		}]>;
	} = $props();

	// 편집기와 같은 수명이다. URL에서 선택만 바뀌거나 답을 받아도 초안과 이력은 그대로 둔다.
	const workspace = $derived(view.workspace ?? null);
	const deck = $derived(view.deck.id);
	let listing = $state.raw<RequestState>();
	let client: RequestClient | undefined;
	onMount(() => {
		client = createRequestClient({ workspace, openEvents, publish: (next) => {
			listing = next;
			if (!next.loading && !next.error) settle(next.workspace, next.requests);
		} });
		client.start();
		return () => {
			client?.dispose();
			client = undefined;
		};
	});
	// 쓰던 핀은 dirty로 알려 편집기가 묻는다.
	untrack(() => keepDrafts)({
		// 커밋과 겹쳐 실패한 조회도 잠긴 것으로 온다. 풀려도 알림이 없으므로 풀릴 때까지 확인한다.
		get held() { return listing?.held === true; },
		drafting: false,
		refresh: async () => client?.refresh()
	});

	const id = $derived(address.get('request'));
	const rows = $derived(listing?.requests.filter((row) => row.workspace === workspace && row.deck === deck && !isWithdrawn(row)) ?? []);
	const row = $derived(id === null ? undefined : rows.find((item) => item.id === id));
	const saved = $derived(row?.request);
	const search = $derived(listSearch('', row));
	const manage = $derived(workspace === null ? resolve(`/(hub)/(live)/requests${search}`) :
		resolve(`/(hub)/w/[name]/requests${search}`, { name: workspace }));
	const issue = $derived((row && positionNotice(row)) ?? (saved ? pinIssue(view, saved.target) : null));
	const position = $derived(row && saved && canOpenTarget(row) ? positionOfPin(view, saved.target) : null);
	const here = $derived(saved && position && atPin(view, saved.target));
	// 이동과 새 글은 현재 주소만 있으면 된다. 저장된 좌표는 대조한 그림에서만 읽는다.
	const located = $derived(!!row && canUsePosition(row) && !issue && !!view.savedTag && !listing?.error);
	const segment = $derived(view.segment);
	const stop = $derived(stopOf(view));
	const result = $derived(view.preview?.result);
	const picture = $derived(!busy && stop && result && result.generation === view.generation.id &&
		stop.segment === result.segment && result.progress === stop.at ? result : null);
	const writable = $derived(!!listing?.writable && save.writable);
	const lock = $derived(pinLock(listing, save));
	const canCreate = $derived(!lock && canCreateRequest(listing, save.writable));
	const stageAllowed = $derived(!busy && !!segment && canCreate);
	const ready = $derived(!!picture && !!listing && !listing.loading && !!segment);
	let details = $state<HTMLElement>();
	let opened: string | null = null;
	const touch = '[@media(hover:none)]:min-h-11';
	const compact = new MediaQuery('(hover: none) and (width < 40rem)');
	let viewing = $state<number>();

	const draft = createPinDraft({
		get view() { return view; },
		get selected() { return here && located ? saved?.target : undefined; },
		get ready() { return ready; },
		get stageAllowed() { return stageAllowed; },
		get picture() { return !!picture; }
	});
	const { begin, beginArea, beginPointing, focusField, clear, change, pick, complete, showPicture } = draft;
	const { active, writing, pointing, selecting, target, region, object, suggested, replacing } = $derived(draft);
	let picker = $state(0);

	/** 교체를 취소한 뒤에 도착한 그림의 답이 새 번호로 붙지 않게 기다리던 선택도 거둔다. */
	function cancel() {
		if (replacing && draft.picking) picker++;
		draft.cancel();
	}

	const block = $derived(pinBlock(lock, save, offline, draft.issue));
	// 쓰는 중인 요청의 영역도 비율이 바뀌면 어긋난다. 작성 칸은 늘 새 요청을 만들어 저장된 것과 겹쳐 세지 않는다.
	const open = $derived(rows.flatMap(({ request }) =>
		request && request.status !== 'done' && 'segment' in request.target ? [request.target] : []));
	const regions = $derived(open.filter(({ region, marks }) => region || marks).length +
		(target && 'segment' in target && (target.region || target.marks) ? 1 : 0));
	const requests = (segments: readonly string[]) => open.filter(({ segment }) => segments.includes(segment)).length;

	$effect(() => { dirty(!!draft.text || draft.sending !== null); });

	// 주소를 처음 열었을 때만 이동한다. SSE로 답이 도착해도 사용자가 고른 다른 자리를 빼앗지 않는다.
	$effect(() => {
		if (active || busy || !listing || listing.loading || listing.error || opened === id) return;
		opened = id;
		viewing = undefined;
		if (id === null) return;
		const requested = Number(address.get('mark'));
		if (located && saved && 'segment' in saved.target && saved.target.marks?.some(({ n }) => n === requested)) viewing = requested;
		const next = position;
		untrack(() => {
			if (next && !here) select(next);
			void tick().then(() => {
				if (details?.parentElement) details.parentElement.scrollTop = 0;
			});
		});
	});

	// 원래 요청이 가리킨 실제 멈춤점의 그림을 받은 뒤에만 연결된 새 글을 연다.
	$effect(() => {
		if (active || !ready || !here || !row?.id || address.get('related') !== '1') return;
		const original = row.id;
		untrack(() => {
			void address.set('related', null, { shallow: true });
			beginPointing(undefined, original);
		});
	});

	/** 다른 요청을 열 때 앞 요청에서 고른 번호를 넘기지 않는다. */
	async function show(next: string | null) {
		if (address.get('mark')) await address.set('mark', null, { shallow: true });
		if (address.get('related')) await address.set('related', null, { shallow: true });
		await address.set('request', next, { shallow: true });
	}

	async function remove() {
		if (!row || saved?.status !== 'open' || !writable || busy || offline || lock) return;
		const selected = row;
		const href = manage;
		// 먼저 선택을 닫아, 거둔 요청을 찾을 수 없다는 안내가 잠깐 나타나지 않게 한다.
		await show(null);
		void withdraw(selected, {
			base: resolve('/').slice(0, -1),
			refresh: async () => { await client?.refresh(); },
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- 요청을 지울 때 resolve로 만든 주소를 보관한다.
			open: () => void goto(href)
		});
	}

	/** 목록에서 고른 번호를 편집기의 정확한 정지 자리에서 강조한다. */
	function locateSaved(n: number) {
		if (busy || !position || !located) return;
		if (!here) select(position);
		viewing = viewing === n && here ? undefined : n;
		void address.set('mark', viewing ? String(viewing) : null, { shallow: true });
		showPicture();
	}

	function submit() {
		if (!target || !client || !writing || !draft.text.trim() || draft.composing || draft.picking || draft.sending || block || draft.uncertain) return;
		draft.failure = '';
		draft.sending = 'waiting';
		if (!view.savedTag) void flush();
	}

	// flush가 먼저 돌아와도 이미 실행 중인 PUT·재조회가 끝나 savedTag가 생기기 전에는 보내지 않는다.
	$effect(() => {
		if (draft.sending !== 'waiting' || !target || !client) return;
		if (block && !block.waits) {
			draft.sending = null;
			draft.failure = '요청을 보내지 않았습니다. 다시 시도해 주세요.';
			return;
		}
		if (block || !view.savedTag) return;
		const current = client;
		draft.sending = 'posting';
		void current.create({ deck, target, text: draft.outgoing }).then((outcome) => {
			if (client !== current) return;
			draft.sending = null;
			if (!outcome.ok) {
				draft.failure = outcome.message;
				draft.uncertain = outcome.unknown;
				focusField();
				return;
			}
			clear();
			show(outcome.request.id);
		});
	});

	/** 입력 칸과 메뉴의 R, 조합 키, 누르고 있는 키는 그대로 둔다. */
	function keys(event: KeyboardEvent) {
		if (draft.dialog || event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229 || draft.composing) return;
		if (!active) {
			if (ready && pointShortcut(event) && !document.querySelector('[aria-grabbed="true"],[data-lifted]')) {
				event.preventDefault();
				beginPointing();
			}
			return;
		}
		// 메뉴의 닫힘 애니메이션이 끝나기 전에 작성 칸으로 초점이 넘어올 수 있다.
		if (event.target === draft.field && (event.ctrlKey || event.metaKey) && event.key === 'Enter') {
			event.preventDefault();
			submit();
		} else if (event.key === 'Escape' &&
			!document.querySelector(':is([role="dialog"],[role="alertdialog"],[role="menu"],[role="listbox"]):not([data-state="closed"]):not([hidden])')) {
			event.preventDefault();
			event.stopPropagation();
			cancel();
		}
	}
</script>

<svelte:window onkeydown={keys} />

{#snippet tools()}
	<div class={['flex flex-wrap items-center', compact.current && !pointing ? 'gap-0' : 'gap-1']} data-pin-tools>
		{#if selecting}
			<Button variant="outline" size="sm" onclick={complete} disabled={!picture || !region}>영역 확정</Button>
			<Button variant="ghost" size="sm" onclick={cancel}>선택 취소</Button>
		{:else}
			{#if pointing || !active}
				<Button bind:ref={draft.pointEntry} class="{touch} disabled:pointer-events-auto" size={pointing ? 'sm' : 'icon-sm'} variant={pointing ? 'secondary' : 'ghost'}
					aria-label={pointing ? undefined : '가리켜 적기'} data-pin-point aria-pressed={pointing}
					disabled={!pointing && !ready || !!draft.sending} aria-keyshortcuts={pointing ? 'Escape' : 'R'}
					title={replacing ? markName(replacing) + '의 원래 위치를 유지합니다 (Esc)' : pointing ? '가리키기 취소 (Esc)' :
						stop ? '가리켜 적기 (R)' : '멈춘 장면을 먼저 고르세요.'}
					onclick={() => pointing ? cancel() : beginPointing()}>
					{#if replacing}{markName(replacing)} 고르기 취소
					{:else if pointing}가리키기 취소
					{:else}<MousePointerClick aria-hidden="true" />{/if}
				</Button>
			{/if}
			{#if pointing}
				<Button variant="ghost" class={touch} size="sm" onclick={focusField}>글 쓰기{draft.marks.length ? ' · ' + draft.marks.length : ''}</Button>
			{:else}
				{#if !compact.current}
					<Button bind:ref={draft.entry} variant="ghost" size="icon-sm" class="disabled:pointer-events-auto" aria-label="영역 선택" data-pin-entry disabled={!stageAllowed || !picture || active}
						title={lock?.message ?? (stop ? '영역 선택' : '멈춘 장면을 먼저 고르세요.')} onclick={beginArea}><SquareDashedMousePointer aria-hidden="true" /></Button>
				{/if}
				<Menu.Root>
					<Menu.Trigger bind:ref={draft.trigger} class={buttonVariants({ variant: 'ghost', size: 'icon-sm', class: 'disabled:pointer-events-auto' })}
						disabled={active || busy} aria-label="요청 남기기" title={lock?.message ?? '요청'} data-pin-menu><MessageSquarePlus aria-hidden="true" /></Menu.Trigger>
					<PinMenu {draft} {view} {rows} {show} {stageAllowed} compact={compact.current} picture={!!picture} />
				</Menu.Root>
			{/if}
		{/if}
	</div>
{/snippet}

{#snippet element(found: ObjectPick | null)}
	<Button size="sm" class={touch} variant="outline" disabled={!found || !ready || active} onclick={() => { if (found) beginPointing(found); }}>
		이 요소에 요청
	</Button>
{/snippet}

{#snippet overlay(frame: HTMLIFrameElement | null)}
	{#if draft.canPick && picture && frame}
		{#key picker}
			<PicturePicker {picture} {frame} canvas={view.deck.canvas} disabled={draft.frozen}
				marks={draft.visible}
				onpending={(value) => draft.picking = value}
				onpick={draft.addPoint} onerror={(message) => draft.failure = message} />
		{/key}
	{:else if picture && region}
		<PinOverlay {frame} {picture} canvas={view.deck.canvas} {region} {object} {suggested} {selecting} {change} {pick} {complete} />
	{:else if picture && here && located && !target && saved && 'segment' in saved.target && saved.target.marks}
		<PinMarks {picture} marks={saved.target.marks} active={viewing} />
	{/if}
{/snippet}

{#snippet side()}
	{#if writing && target}
		<PinForm {draft} {target} {view} {rows} {name} {select} {submit} {cancel} locked={!!lock}
			error={listing?.error} blocked={block?.message} refresh={() => void client?.refresh()} />
	{:else if id !== null && !active}
		<section class="grid gap-2 border-b bg-background p-3 break-words" aria-label="선택한 요청" bind:this={details} data-pin-request={id}>
			<div class="flex items-center justify-between gap-1">
				<h3 class="mr-auto font-semibold">요청{saved ? ' · ' + statusNames[saved.status] : ''}</h3>
				{#if saved?.status === 'open'}
					<Button size="sm" variant="ghost" class="text-destructive [@media(hover:none)]:min-h-11"
						disabled={!writable || !!lock || busy || offline} onclick={remove}>요청 삭제</Button>
				{/if}
				<Button size="sm" variant="ghost" class="[@media(hover:none)]:min-h-11" onclick={() => show(null)}>닫기</Button>
			</div>
			{#if !listing || listing.loading}<p role="status">요청을 읽는 중입니다.</p>
			{:else if issue || (!saved && !listing.error)}<p role="status" class="text-warning">{issue ?? '이 덱에서 요청을 찾을 수 없습니다.'}</p>{/if}
			{#if saved}
				<PinPlace target={saved.target} {name} />
				{#if 'segment' in saved.target && (saved.target.marks || saved.target.reference)}
					<p class="whitespace-pre-wrap [overflow-wrap:anywhere]">{saved.text}</p>
					{#key id}<TargetData target={saved.target} historical={!!issue} active={located ? viewing : undefined} locate={located && position ? locateSaved : undefined} />{/key}
				{:else}
					<TargetData target={saved.target} />
					<p class="whitespace-pre-wrap [overflow-wrap:anywhere]">{saved.text}</p>
				{/if}
				{#if !here && position}
					{@const place = position}
					<Button size="sm" variant="outline" disabled={busy} onclick={() => select(place)}>표시한 장면으로</Button>
				{:else if !issue && !position && workspace !== null && 'scene' in saved.target}
					<a class="underline" href={resolve(`/(hub)/w/[name]/scenes?scene=${encodeURIComponent(saved.target.scene)}`, { name: workspace })}>컴포넌트 열기</a>
				{/if}
				<div aria-live="polite">
					{#if saved.status === 'done'}
						<h4 class="font-semibold">답변</h4>
						<p class="whitespace-pre-wrap [overflow-wrap:anywhere]" data-pin-reply {@attach row && seen(row)}>{saved.reply}</p>
					{/if}
				</div>
				{#if saved.status !== 'open'}
					<p class="text-xs text-muted-foreground">{statusNames[saved.status]} 상태의 요청은 삭제할 수 없습니다.</p>
				{:else if !writable || lock || offline}
					<p class="text-xs text-muted-foreground">{offline ? '연결을 확인해 주세요.' : '지금은 요청을 삭제할 수 없습니다.'}</p>
				{/if}
			{/if}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- manage는 현재 작업 공간과 요청으로 resolve한 주소다. -->
			<a class="w-fit text-xs underline underline-offset-4 hover:text-selected [@media(hover:none)]:min-h-11 [@media(hover:none)]:content-center" href={manage}>{saved ? '요청 관리' : '요청 목록 열기'}</a>
			{#if row && saved?.status === 'open'}<AskAgent {workspace} open={[row]} />{/if}
		</section>
	{:else if !active}
		<div class="grid min-w-0 grid-cols-1 gap-2 p-3">
			<h3 class="font-semibold">이 덱의 요청 {rows.length}개</h3>
			{#if segment}
				<Button variant="outline" disabled={!stageAllowed} onclick={() => { if (segment) begin({ segment: segment.id }); }}>이 슬라이드에 요청 남기기</Button>
			{/if}
			{#each rows as item (item.file)}
				<button type="button" class="grid w-full min-w-0 grid-cols-1 gap-1 rounded-md border p-2 text-left hover:bg-muted" disabled={!item.id} onclick={() => show(item.id)}>
					{#if item.request}
						<span class="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
							<span class="shrink-0">{statusNames[item.request.status]}</span>
							{#each pinParts(item.request.target, name) as part, i (i)}
								<span class="shrink-0">·</span>
								<span class={i === 0 ? 'truncate' : 'max-w-[48%] truncate'} title={part}>{part}</span>
							{/each}
						</span>
					{/if}
					<span class="line-clamp-3 wrap-anywhere">{item.request?.text ?? item.file}</span>
				</button>
			{/each}
		</div>
	{/if}
	{#if listing?.error || listing?.disconnected}
		<div class="flex flex-wrap items-center gap-1 border-b p-3">
			<p class="text-warning" role="status">{listing.error ?? '요청 알림 연결이 끊겼습니다.'}</p>
			<Button size="sm" variant="outline" onclick={() => void client?.refresh()}>요청 다시 불러오기</Button>
		</div>
	{/if}
{/snippet}

{@render children({ tools, side, overlay, element, active, canCreate, pointing, regions, requests, selection: id, expanded: writing || (!active && id !== null) })}

<Dialog.Root bind:open={draft.dialog}>
	<Dialog.Content closable={false} onCloseAutoFocus={(event) => {
		event.preventDefault();
		if (writing) focusField();
	}}>
		<Dialog.Header>
			<Dialog.Title>작성한 요청을 버릴까요?</Dialog.Title>
			<Dialog.Description>요청을 남기지 않고 작성을 끝냅니다.</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Dialog.Close class={buttonVariants({ variant: 'outline' })}>계속 작성</Dialog.Close>
			<Button variant="destructive" onclick={clear}>버리기</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
