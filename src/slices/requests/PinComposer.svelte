<script lang="ts">
	import { onMount, tick, untrack, type Snippet } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { Button, buttonVariants } from '$hub-ui/ui/button/index.ts';
	import * as Menu from '$hub-ui/ui/dropdown-menu/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import { listSearch, statusNames } from './list.client.ts';
	import { isWithdrawn, settle, withdraw } from './withdrawal.svelte.ts';
	import AskAgent from './AskAgent.svelte';
	import { createRequestClient, type KeepDrafts, type OpenEvents, type RequestClient, type RequestState } from './request.client.ts';
	import {
		atPin, pinBlock, pinIssue, pinLock, pinParts, positionOfPin, stopOf,
		type PinView, type Position, type PinTarget, type Region, type Saving
	} from './pin.client.ts';
	import type { ObjectPick } from './object.client.ts';
	import ObjectData from './ObjectData.svelte';
	import type { ObjectJson } from './request.wire.ts';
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
			active: boolean; expanded: boolean; selection: string | null; regions: number; requests: (segments: readonly string[]) => number;
			side: Snippet; tools: Snippet; overlay: Snippet<[HTMLIFrameElement | null]>;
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
	const issue = $derived(row?.issues[0]?.message ?? (saved ? pinIssue(view, saved.target) : null));
	const position = $derived(saved && !issue ? positionOfPin(view, saved.target) : null);
	const here = $derived(saved && !issue && atPin(view, saved.target));
	const segment = $derived(view.segment);
	const stop = $derived(stopOf(view));
	const result = $derived(view.preview?.result);
	const picture = $derived(!busy && stop && result && result.generation === view.generation.id &&
		stop.segment === result.segment && result.progress === stop.at ? result : null);
	const writable = $derived(!!listing?.writable && save.writable);
	const lock = $derived(pinLock(listing, save));
	const stageAllowed = $derived(!busy && writable && !!segment);
	let target = $state.raw<PinTarget | null>(null);
	// 쓰는 중인 요청의 영역도 비율이 바뀌면 어긋난다. 작성 칸은 늘 새 요청을 만들어 저장된 것과 겹쳐 세지 않는다.
	const open = $derived(rows.flatMap(({ request }) =>
		request && request.status !== 'done' && 'segment' in request.target ? [request.target] : []));
	const regions = $derived(open.filter(({ region, marks }) => region || marks).length + (target && 'segment' in target && target.region ? 1 : 0));
	const requests = (segments: readonly string[]) => open.filter(({ segment }) => segments.includes(segment)).length;
	let selecting = $state(false);
	let text = $state('');
	let composing = $state(false);
	let failure = $state('');
	let sending = $state<'waiting' | 'posting' | null>(null);
	let uncertain = $state(false);
	let dialog = $state(false);
	let entry = $state<HTMLButtonElement | null>(null);
	let trigger = $state<HTMLButtonElement | null>(null);
	let field = $state<HTMLTextAreaElement | null>(null);
	let details = $state<HTMLElement>();
	let opened: string | null = null;
	let area = $state(false);
	/** 아직 사람이 잡지 않은 처음 사각형을 보이는 중이다 */
	let suggested = $state(false);
	/** 쓰던 요청의 영역을 다시 잡기 전의 값이다. 조정을 취소하면 글을 둔 채 이 영역으로 돌아간다. */
	let before = $state.raw<{ region: Region; object?: ObjectJson } | null>(null);

	const active = $derived(target !== null);
	const writing = $derived(active && !selecting);
	const draftIssue = $derived(target && pinIssue(view, target));
	const region = $derived.by(() => {
		if (target) return 'segment' in target && !draftIssue && atPin(view, target) ? target.region : null;
		return here && saved && 'segment' in saved.target ? saved.target.region : null;
	});
	/** 지금 보이는 영역이 물체를 눌러 고른 것이면 그 물체다. */
	const object = $derived.by(() => {
		const shown = target ?? (here ? saved?.target : undefined);
		return shown && 'segment' in shown && region ? shown.object : undefined;
	});
	const block = $derived(pinBlock(lock, save, offline,
		draftIssue ?? (target && 'segment' in target && target.region && !region ? '선택한 장면으로 돌아가 주세요.' : null)));

	$effect(() => { dirty(!!text || sending !== null); });

	// 주소를 처음 열었을 때만 이동한다. SSE로 답이 도착해도 사용자가 고른 다른 자리를 빼앗지 않는다.
	$effect(() => {
		if (active || busy || !listing || listing.loading || listing.error || opened === id) return;
		opened = id;
		if (id === null) return;
		const next = position;
		untrack(() => {
			if (next && !here) select(next);
			void tick().then(() => {
				if (details?.parentElement) details.parentElement.scrollTop = 0;
			});
		});
	});

	function show(next: string | null) {
		void address.set('request', next, { shallow: true });
	}

	async function remove() {
		if (!row || saved?.status !== 'open' || !writable || busy || offline || lock) return;
		const selected = row;
		const href = manage;
		// 먼저 선택을 닫아, 거둔 요청을 찾을 수 없다는 안내가 잠깐 나타나지 않게 한다.
		await address.set('request', null, { shallow: true });
		void withdraw(selected, {
			base: resolve('/').slice(0, -1),
			refresh: async () => { await client?.refresh(); },
			// eslint-disable-next-line svelte/no-navigation-without-resolve -- 요청을 지울 때 resolve로 만든 주소를 보관한다.
			open: () => void goto(href)
		});
	}

	function begin(next: PinTarget) {
		if (!stageAllowed || active) return;
		area = 'segment' in next && !!next.region;
		selecting = area;
		target = next;
		if (!area) focusField();
	}

	function beginArea() {
		if (!picture || !stop) return;
		const previous = here && saved && 'segment' in saved.target ? saved.target.region : null;
		suggested = previous === null;
		const box = previous ?? { x: 314, y: 188, w: 540, h: 254 };
		begin({ segment: stop.segment, ...(stop.beat !== undefined && { beat: stop.beat }), region: box });
	}

	function change(box: Region) {
		if (target && 'segment' in target) {
			suggested = false;
			const { segment, beat } = target;
			target = { segment, ...(beat !== undefined && { beat }), region: box };
		}
	}

	function pick(found: ObjectPick) {
		if (!target || !('segment' in target)) return;
		target = { ...target, ...found };
		endSelection();
	}

	function focusField() {
		void tick().then(() => {
			const panel = field?.closest('[data-editor-details]');
			if (panel) panel.scrollTop = 0;
			field?.focus();
		});
	}

	function adjustArea() {
		before = region ? { region, ...(object && { object }) } : null;
		selecting = true;
	}

	function endSelection() {
		selecting = false;
		before = null;
		focusField();
	}

	function complete() {
		if (region && picture && selecting) endSelection();
	}

	function clear() {
		dialog = false;
		text = failure = '';
		uncertain = composing = selecting = false;
		before = null;
		sending = null;
		target = null;
		void tick().then(() => {
			const origin = area && entry && !entry.disabled ? entry : trigger;
			origin?.focus({ preventScroll: true });
		});
	}

	function cancel() {
		if (sending === 'posting') return;
		sending = null;
		if (selecting && before) {
			if (target && 'segment' in target) target = { ...target, ...before };
			endSelection();
		} else if (text) dialog = true;
		else clear();
	}

	function submit() {
		if (!target || !client || !writing || !text.trim() || composing || sending || block || uncertain) return;
		failure = '';
		sending = 'waiting';
		if (!view.savedTag) void flush();
	}

	// flush가 먼저 돌아와도 이미 실행 중인 PUT·재조회가 끝나 savedTag가 생기기 전에는 보내지 않는다.
	$effect(() => {
		if (sending !== 'waiting' || !target || !client) return;
		if (block && !block.waits) {
			sending = null;
			failure = '요청을 보내지 않았습니다. 다시 시도해 주세요.';
			return;
		}
		if (block || !view.savedTag) return;
		const current = client;
		sending = 'posting';
		void current.create({ deck, target, text }).then((outcome) => {
			if (client !== current) return;
			sending = null;
			if (!outcome.ok) {
				failure = outcome.message;
				uncertain = outcome.unknown;
				focusField();
				return;
			}
			clear();
			show(outcome.request.id);
		});
	});

	function keys(event: KeyboardEvent) {
		if (!active || dialog || event.defaultPrevented || event.isComposing || event.keyCode === 229 || composing) return;
		// 메뉴의 닫힘 애니메이션이 끝나기 전에 작성 칸으로 초점이 넘어올 수 있다.
		if (event.target === field && (event.ctrlKey || event.metaKey) && event.key === 'Enter') {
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
	<div class="flex flex-wrap items-center gap-1" data-pin-tools>
		{#if selecting}
			<Button variant="outline" size="sm" onclick={complete} disabled={!picture || !region}>영역 확정</Button>
			<Button variant="ghost" size="sm" onclick={cancel}>선택 취소</Button>
		{:else}
			<Button bind:ref={entry} variant="outline" size="sm" data-pin-entry disabled={!stageAllowed || !picture || active}
				title={lock?.message ?? (stop ? '이 장면에서 영역 선택' : '멈춘 장면을 먼저 고르세요.')} onclick={beginArea}>영역 선택</Button>
			<Menu.Root>
				<Menu.Trigger bind:ref={trigger} class={buttonVariants({ variant: 'ghost', size: 'sm' })}
					disabled={active || busy} aria-label="요청 남기기" title={lock?.message} data-pin-menu>요청</Menu.Trigger>
				<Menu.Content align="end" class="max-h-80 w-56" onCloseAutoFocus={(event) => {
					if (active) event.preventDefault();
				}}>
					{#if segment}
						{@const current = segment}
						{#if stop?.beat !== undefined}
							{@const beat = stop.beat}
							<Menu.Item disabled={!stageAllowed} onSelect={() => begin({ segment: current.id, beat })}>이 장면 요청</Menu.Item>
						{/if}
						<Menu.Item disabled={!stageAllowed} onSelect={() => begin({ segment: current.id })}>슬라이드 요청</Menu.Item>
						<Menu.Item disabled={!stageAllowed || !!pinIssue(view, { scene: current.scene })}
							onSelect={() => begin({ scene: current.scene })}>컴포넌트 요청</Menu.Item>
					{/if}
					{#if rows.length}
						<Menu.Separator />
						<Menu.Label>이 덱의 요청 {rows.length}개</Menu.Label>
						{#each rows as item (item.file)}
							<Menu.Item disabled={!item.id} onSelect={() => show(item.id)}>
								{#if item.request}<span class="shrink-0 text-2xs text-muted-foreground">{statusNames[item.request.status]}{item.place?.number ? ' · ' + item.place.number + '번' : ''}</span>{/if}
								<span class="truncate">{item.request?.text ?? item.file}</span>
							</Menu.Item>
						{/each}
					{/if}
				</Menu.Content>
			</Menu.Root>
		{/if}
	</div>
{/snippet}

{#snippet overlay(frame: HTMLIFrameElement | null)}
	{#if picture && region}
		<PinOverlay {frame} {picture} canvas={view.deck.canvas} {region} {object} {suggested} {selecting} {change} {pick} {complete} />
	{:else if picture && here && !target && saved && 'segment' in saved.target && saved.target.marks}
		<PinMarks {picture} marks={saved.target.marks} />
	{/if}
{/snippet}

{#snippet side()}
	{#if writing && target}
		<div class="border-b bg-background p-3" data-pin-side>
			<form class="grid gap-3" aria-busy={!!sending}
				aria-labelledby="pin-composer-title" data-pin-composer onsubmit={(event) => { event.preventDefault(); submit(); }}>
				<div>
					<h3 id="pin-composer-title" class="font-semibold">요청 남기기</h3>
					<PinPlace {target} {name} />
				</div>
				{#if object}<ObjectData {object} />{/if}
				<div class="grid gap-1">
					<label for="pin-request-text">요청 내용</label>
					<Textarea id="pin-request-text" rows={2} class="max-h-56" bind:ref={field} bind:value={text} readonly={!!sending}
						oncompositionstart={() => composing = true} oncompositionend={() => composing = false} />
				</div>
				{#if sending}
					<p role="status">{sending === 'posting' ? '요청을 남기는 중입니다.' :
						listing?.error ? '요청 목록을 다시 불러오는 중입니다.' :
							lock ? '허브 밖에서 바뀐 파일을 확인하면 이어서 남깁니다.' : '덱 저장을 기다리는 중입니다.'}</p>
				{:else if block || failure}
					<p role="status" class="text-2xs break-words text-destructive" data-pin-error>{block?.message ?? failure}</p>
				{/if}
				{#if uncertain}
					<p class="text-2xs">이미 저장됐을 수 있습니다. 요청 목록에서 같은 글을 먼저 확인해 주세요.</p>
					<Button variant="outline" size="sm" onclick={() => void client?.refresh()}>목록 다시 불러오기</Button>
					{#each rows.filter((item) => item.request?.text === text) as match (match.file)}
						<p class="break-words text-2xs">{match.request && pinParts(match.request.target, name).join(' · ')} · {match.request?.at}</p>
					{:else}
						{#if !listing?.error}<Button size="sm" variant="outline" onclick={() => uncertain = false}>같은 글이 없어 다시 작성</Button>{/if}
					{/each}
				{/if}
				{#if target && 'segment' in target && target.region && !region && !draftIssue}
					{@const original = positionOfPin(view, target)}
					{#if original}<Button size="sm" variant="outline" onclick={() => select(original)}>표시한 장면으로</Button>{/if}
				{/if}
				<div class="flex flex-wrap justify-end gap-1">
					{#if area && region}<Button size="sm" variant="ghost" disabled={!!sending || uncertain} onclick={adjustArea}>영역 조정</Button>{/if}
					<Button size="sm" variant="ghost" disabled={sending === 'posting'} onclick={cancel}>취소</Button>
					<Button size="sm" type="submit" disabled={!!block || !text.trim() || !!sending || uncertain}>{sending ? '남기는 중…' : failure ? '다시 시도' : '남기기'}</Button>
				</div>
			</form>
		</div>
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
				<TargetData target={saved.target} />
				<p class="whitespace-pre-wrap [overflow-wrap:anywhere]">{saved.text}</p>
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

{@render children({ tools, side, overlay, active, regions, requests, selection: id, expanded: writing || (!active && id !== null) })}

<Dialog.Root bind:open={dialog}>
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
