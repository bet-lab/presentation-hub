<!-- 같은 참고 주소의 글과 표시를 한 초안에 둔다. 보던 그림의 판만 달라지면 글은 지키고 저장은 보류한다. -->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import PictureBoard from './RequestPicture.svelte';
	import CopyPictureText from './CopyPictureText.svelte';
	import { pointLabel } from './point-label.client.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import AskAgent from './AskAgent.svelte';
	import RequestCopy from './RequestCopy.svelte';
	import { openRequests } from './ask.client.ts';
	import { groupName, placeName } from './place.client.ts';
	import { isWithdrawn } from './withdrawal.svelte.ts';
	import { seen } from './replies.svelte.ts';
	import { canCreateRequest, type RequestClient, type RequestState } from './request.client.ts';
	import { formatReference, type ReferenceTargetJson } from './request.wire.ts';
	import {
		asksOf, matchingPicture, pointShortcut, referenceRequests, requestHref, requestText, reviseText, withRelated,
		type Ask, type PictureText, type ReferenceDraft, type RequestPicture
	} from './reference-request.client.ts';

	const uid = $props.id();
	const touch = '[@media(hover:none)]:min-h-11';
	const base = resolve('/').slice(0, -1);
	let { client, snapshot, reference, target, linked, writable, drafts, draftKey, picture, mark, related }: {
		picture?: RequestPicture; mark: number; related: boolean;
		client: RequestClient; snapshot: RequestState; reference: string; target: ReferenceTargetJson;
		linked: string | null; writable: boolean | null; drafts: Map<string, ReferenceDraft>; draftKey: string;
	} = $props();
	const draft = $state<ReferenceDraft>(untrack(() => drafts.get(draftKey) ?? {
		workspace: snapshot.workspace, ask: null, text: '', saving: false, error: '', saved: ''
	}));
	untrack(() => drafts.set(draftKey, draft));
	let open = $state(false);
	let pointing = $state(false);
	let waiting = $state(false);
	let composing = $state(false);
	let point = $state<HTMLButtonElement | null>(null);
	let viewing = $state.raw<PictureText>();
	let viewed = $state(0);
	const unfold = $derived(picture && 'render' in picture ? picture.unfold : undefined);
	const folded = $derived(!!unfold);
	let revealOnClose = '';
	const stale = $derived(!!draft.focus && !matchingPicture(draft.focus, picture?.basis));
	const triggers = $state<Record<Ask['id'], HTMLButtonElement | null>>({ theme: null, scene: null, change: null });
	let input = $state<HTMLTextAreaElement | null>(null);
	let title = $state<HTMLElement | null>(null);
	const answer = (id: string) => snapshot.requests.find((row) => row.deck === null && row.id === id);
	let verified = $state('');
	let retry = $state(0);
	let problem = $state('');
	const enabled = $derived(canCreateRequest(snapshot, writable) && !snapshot.disconnected);
	const rows = $derived(referenceRequests(snapshot, reference));
	const copyDisabled = $derived(!!snapshot.error || snapshot.disconnected);
	const pending = $derived(snapshot.refused ? [] :
		openRequests(snapshot.requests, snapshot.workspace).filter((row) => !isWithdrawn(row)));
	const library = $derived(new Map(pending.filter((row) => row.deck === null).map((row) => [row.id, row])));
	// 여러 건을 같은 대상에 남겨도 전체 복사와 안내는 한 번만 보인다.
	const savedRows = $derived(rows.filter((row) => row.id !== linked || verified === linked).map((row) => ({
		row, saved: row.id === draft.saved && row.status === 'open', current: library.get(row.id)
	})));
	const featured = $derived(savedRows.find(({ saved }) => saved) ?? savedRows.find(({ current }) => current));
	const asks = $derived(asksOf(target));
	const ask = $derived(asks.find(({ id }) => id === draft.ask) ?? asks[0]);
	/** 보낼 글 전체다. 첫 줄이 정해진 일은 더 적지 않아도 된다. */
	const wording = $derived(requestText(ask, draft.text));
	let consumed = $state('');
	const relation = $derived(related && linked !== consumed ? linked : null);
	const original = $derived(relation === verified ? relation : null);
	const outgoing = $derived(original ? withRelated(wording, original) : wording);
	const ready = $derived(enabled && !draft.saving && !waiting && !composing && !stale && !viewing && !(relation && !original) && !!wording.trim());

	$effect(() => {
		const id = linked;
		void retry;
		verified = '';
		problem = '';
		if (id === null) return;
		let current = true;
		void client.read({ deck: null, id }).then((result) => {
			if (!current) return;
			if (!result.ok) problem = result.message;
			else if (formatReference(result.request.target) !== reference) problem = '이 요청은 다른 대상을 가리킵니다.';
			else {
				verified = id;
				const { target: saved, text } = result.request;
				if (open || pointing) return;
				if (related) {
					if (picture) begin();
					else void toggle(true);
				} else if ('focus' in saved && saved.focus?.marks.some((m) => m.n === mark)) {
					begin({ text, focus: saved.focus }, mark);
				}
			}
		});
		return () => { current = false; };
	});

	// 개별 확인과 목록 중 어느 쪽이 늦어도 첫 표시에서만 찾아간다. 답이 갱신될 때는 초점을 두지 않는다.
	const located = $derived(verified && rows.some((row) => row.id === verified) ? verified : '');
	$effect(() => {
		if (located && document.activeElement === document.body) {
			document.getElementById('request-' + located)?.scrollIntoView({ block: 'center' });
		}
	});

	/** 1개 이상의 표시를 남긴 초안은 그림과 함께 연다. */
	function begin(saved?: PictureText, n = 0) {
		if (draft.saving) return;
		viewing = saved;
		viewed = n;
		open = false;
		pointing = true;
	}

	/** 그림과 글이 같은 초안을 편집한다. */
	function change(next: PictureText) {
		draft.text = next.text;
		draft.focus = next.focus;
	}

	/** 창을 닫을 때 열었던 작업 단추로 돌아간다. */
	async function toggle(value: boolean) {
		if (value) viewing = undefined;
		open = value;
		await tick();
		(value ? input : triggers[ask.id])?.focus();
	}

	/** 열어 둔 채 다른 일을 고르면 쓰던 글에 첫 줄만 바꾼다. */
	function choose(next: Ask) {
		const same = open && ask.id === next.id;
		draft.ask = next.id;
		if (!same && draft.focus) begin();
		else void toggle(!same);
	}

	/** 응답이 도착한 때에도 같은 초안이면 저장한 글과 표시만 비운다. */
	async function send() {
		if (!ready) return;
		const { text } = draft;
		const sent = outgoing;
		draft.saving = true;
		draft.error = '';
		draft.saved = '';
		const aimed = draft.focus && !('set' in target) ? { ...target, focus: draft.focus } : target;
		const expand = unfold;
		const result = await client.create({ deck: null, target: aimed, text: sent });
		draft.saving = false;
		if (!result.ok) {
			draft.error = result.message + (result.unknown ? ' 다시 보내기 전에 요청 목록을 확인하세요.' : '');
			return;
		}
		draft.saved = result.request.id;
		if ('theme' in aimed) {
			if (pointing) revealOnClose = draft.saved;
			expand?.(aimed.theme);
		}
		if (original) consumed = original;
		if (draft.text === text) {
			change({ text: '' });
			pointing = false;
			if (open && input?.isConnected) {
				if (input.form?.contains(document.activeElement) || document.activeElement === document.body) await toggle(false);
				else open = false;
			}
		}
	}

	/** 초점을 돌린 뒤 방금 저장한 테마 요청과 복사 단추까지 보인다. */
	function returnToPoint(event: Event) {
		event.preventDefault();
		(point ?? triggers[ask.id])?.focus();
		if (revealOnClose && point?.isConnected && document.activeElement === point) {
			document.getElementById('request-' + revealOnClose)?.scrollIntoView({ block: 'nearest' });
		}
		revealOnClose = '';
	}

	/** 글을 적거나 다른 창을 조작하는 동안에는 R을 받지 않는다. */
	function keyboard(event: KeyboardEvent) {
		if (!pointing && picture && pointShortcut(event)) {
			event.preventDefault();
			begin();
			return;
		}
		if (event.key === 'Escape' && !event.isComposing && event.keyCode !== 229 && !event.defaultPrevented && open &&
			event.target instanceof Element && event.target.closest('[data-reference-request]')) {
			event.preventDefault();
			event.stopPropagation();
			void toggle(false);
		}
	}
</script>

<svelte:window onkeydowncapture={keyboard} />

{#snippet feedback()}
	{#if draft.error || snapshot.error || snapshot.disconnected}
		<p role="alert">{draft.error || snapshot.error || '요청 알림에 다시 연결하고 있습니다.'}
			{#if snapshot.error}<Button variant="outline" onclick={() => client.refresh()}>요청 다시 불러오기</Button>{/if}
		</p>
	{/if}
{/snippet}

{#snippet fields()}
	<form class="min-w-0 space-y-2" onsubmit={(event) => { event.preventDefault(); void send(); }}>
		{#if pointing && asks.length > 1}
			<div role="group" aria-label="요청 종류" class="flex flex-wrap gap-1">
				{#each asks as entry (entry.id)}
					<Button variant={ask.id === entry.id ? 'secondary' : 'outline'} aria-pressed={ask.id === entry.id}
						disabled={draft.saving} class={touch} onclick={() => draft.ask = entry.id}>{entry.action}</Button>
				{/each}
			</div>
		{/if}
		<div class="grid gap-1">
			<label class="font-medium" for={uid + '-text'}>요청 글</label>
			{#if ask.line}<p id={uid + '-line'} data-request-line>{ask.line}</p>{/if}
			<Textarea id={uid + '-text'} class="max-h-48 resize-y" aria-describedby={ask.line ? uid + '-line' : undefined}
				placeholder={ask.line ? '더 바라는 점이 있으면 이어서 적어 주세요.' : undefined} bind:ref={input}
				oncompositionstart={() => composing = true} oncompositionend={() => composing = false}
				bind:value={() => draft.text, (value) => change(reviseText(draft.focus, value))} readonly={draft.saving} />
		</div>
		{#if original}<p class="text-xs wrap-anywhere text-muted-foreground">관련 요청 · {original}</p>{/if}
		{#if !enabled && !snapshot.loading}
			<p role="status" class="text-xs text-muted-foreground">{snapshot.held ? '허브 밖에서 바뀐 파일을 확인한 뒤 남길 수 있습니다.' : '지금은 요청을 남길 수 없습니다. 글과 표시를 복사해 전달하세요.'}</p>
		{/if}
		{#if pointing}{@render feedback()}{/if}
		<div class="flex flex-wrap justify-end gap-2">
			<Button variant="ghost" class={[touch, '[@media(hover:none)]:min-w-11']} disabled={draft.saving} onclick={() => pointing ? pointing = false : toggle(false)}>취소</Button>
			{#if !enabled && !snapshot.loading && !waiting}<CopyPictureText {reference} workspace={snapshot.workspace} text={outgoing} focus={draft.focus} />{/if}
			<Button type="submit" class={touch} disabled={!ready}>{draft.saving ? '저장 중' : waiting ? '대상 확인 중' : '요청 남기기'}</Button>
		</div>
	</form>
{/snippet}

<Dialog.Root bind:open={() => pointing, (value) => { if (!draft.saving) pointing = value; }}>
	<Dialog.Content closable={false} class="max-h-[94dvh] overflow-y-auto sm:max-w-6xl"
		onEscapeKeydown={(event) => { if (event.isComposing || event.keyCode === 229) event.preventDefault(); }}
		onOpenAutoFocus={(event) => { event.preventDefault(); (!viewing && matchMedia('(hover: hover)').matches ? input : title)?.focus({ preventScroll: true }); }}
		onCloseAutoFocus={returnToPoint}>
		<Dialog.Header>
			<Dialog.Title bind:ref={title} tabindex={-1}>{viewing ? '가리킨 대상' : '가리켜 적기'}</Dialog.Title>
			<Dialog.Description class="wrap-anywhere">
				{#if 'theme' in target}
					<strong class="block text-foreground">공용 테마{picture ? ' · ' + picture.label : ''}</strong>
					이 테마를 쓰는 모든 덱에 반영됩니다.
				{:else}
					<strong class="text-foreground">{picture?.label ?? '참고 자료'}</strong>
				{/if}
			</Dialog.Description>
		</Dialog.Header>
		{#if viewing}
			<PictureBoard {picture} showLabel={false} draft={viewing} {change} input={null} saving={false} viewing={viewed}>
				<p class="whitespace-pre-wrap wrap-anywhere">{viewing.text}</p>
				<Button variant="outline" class={touch} onclick={() => pointing = false}>닫기</Button>
			</PictureBoard>
		{:else}
			<PictureBoard {picture} showLabel={false} {draft} {change} {input} saving={draft.saving} {composing} {waiting} onpending={(value) => waiting = value} children={fields} />
		{/if}
	</Dialog.Content>
</Dialog.Root>

<section class="min-w-0 max-w-xl space-y-2 wrap-anywhere" aria-label={reference + ' 요청'} data-reference-request={reference} inert={pointing}>
	<div class="flex flex-wrap items-center gap-2">
		{#if !folded}
			{#each asks as entry (entry.id)}
				<!-- 묶음은 테마의 재료로 모은다. 작성하는 동안에는 보내는 단추만 채운다. -->
				<Button variant={'set' in target && entry.id === 'theme' && !open ? 'default' : 'outline'} class={touch} bind:ref={triggers[entry.id]}
					aria-expanded={open && ask.id === entry.id} onclick={() => choose(entry)} disabled={!enabled && !draft.text && !open}>{entry.action}</Button>
			{/each}
		{/if}
		{#if picture}
			<Button variant="outline" class={touch} data-point-request aria-keyshortcuts="R" bind:ref={point} disabled={draft.saving}
				onclick={() => begin()}>가리켜 적기</Button>
		{/if}
		{#if !folded}<span class="text-xs text-muted-foreground">{reference}</span>{/if}
	</div>
	{#if !folded}
		{#if open}{@render fields()}{/if}
		{#if !pointing}{@render feedback()}{/if}
		{#if problem}
			<p role="alert">{problem} <Button variant="outline" onclick={() => retry++}>요청 다시 확인</Button></p>
		{/if}
		{#if draft.saved && snapshot.error}
			<p role="status">요청을 남겼습니다. 요청 목록에서 보낼 말을 복사해 에이전트에게 전달하세요.</p>
		{/if}
		<div aria-live="polite" class="divide-y divide-border">
			{#each savedRows as { row, saved, current } (row.id)}
				<article id={'request-' + row.id} class={['space-y-2 py-2', row.id === verified && 'bg-muted px-2']}>
					<div class="flex flex-wrap items-center justify-between gap-1">
						{#if saved}
							<strong class="flex items-center gap-1"><CircleCheck class="size-4 text-selected" aria-hidden="true" />요청을 저장했습니다</strong>
						{:else}
							<strong>{row.status === 'done' ? '완료' : row.status === 'doing' ? '진행 중' : '열림'}</strong>
						{/if}
						<Button variant="link" href={requestHref(base, snapshot.workspace, row.id)} class={['px-0 underline', touch]}>요청에서 보기</Button>
					</div>
					{#if saved && current}<p class="text-xs text-muted-foreground">{groupName(current)} · {placeName(current)}</p>{/if}
					<p class={['whitespace-pre-wrap', saved && 'font-semibold']}>{row.text}</p>
					{#if 'focus' in row.target && row.target.focus}
						{#each row.target.focus.marks as entry (entry.n)}
							<Button variant="link" class={['h-auto max-w-full justify-start px-0 text-left whitespace-normal wrap-anywhere', touch]}
								onclick={() => {
									if ('focus' in row.target && row.target.focus) begin({ text: row.text, focus: row.target.focus }, entry.n);
								}}>{pointLabel(entry)}</Button>
						{/each}
					{/if}
					{#if current && row === featured?.row}
						<AskAgent workspace={snapshot.workspace} open={pending} {current} disabled={copyDisabled} />
					{:else if current}
						<RequestCopy workspace={snapshot.workspace} rows={[current]} disabled={copyDisabled} />
					{/if}
					{#if row.status === 'done'}
						{@const entry = answer(row.id)}
						<p class="whitespace-pre-wrap" {@attach entry && seen(entry)}><strong>답변</strong> {row.reply}</p>
					{/if}
				</article>
			{/each}
		</div>
	{/if}
</section>
