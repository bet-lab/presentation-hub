<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import AskAgent from './AskAgent.svelte';
	import RequestCopy from './RequestCopy.svelte';
	import { openRequests } from './ask.client.ts';
	import { groupName, placeName } from './place.client.ts';
	import { isWithdrawn } from './withdrawal.svelte.ts';
	import { seen } from './replies.svelte.ts';
	import type { RequestClient, RequestState } from './request.client.ts';
	import { formatReference, type ReferenceTargetJson } from './request.wire.ts';
	import { asksOf, referenceRequests, requestHref, requestText, type Ask, type ReferenceDraft } from './reference-request.client.ts';

	const uid = $props.id();
	const touch = '[@media(hover:none)]:min-h-11';
	const base = resolve('/').slice(0, -1);
	let { client, snapshot, reference, target, linked, writable, drafts, draftKey }: {
		client: RequestClient; snapshot: RequestState; reference: string; target: ReferenceTargetJson;
		linked: string | null; writable: boolean; drafts: Map<string, ReferenceDraft>; draftKey: string;
	} = $props();
	const draft = $state<ReferenceDraft>(untrack(() => drafts.get(draftKey) ?? {
		workspace: snapshot.workspace, ask: null, text: '', saving: false, error: '', saved: ''
	}));
	untrack(() => drafts.set(draftKey, draft));
	let open = $state(false);
	const triggers = $state<Record<Ask['id'], HTMLButtonElement | null>>({ theme: null, scene: null, change: null });
	let input = $state<HTMLTextAreaElement | null>(null);
	const answer = (id: string) => snapshot.requests.find((row) => row.deck === null && row.id === id);
	let verified = $state('');
	let retry = $state(0);
	let problem = $state('');
	const enabled = $derived(writable && snapshot.writable && !snapshot.disconnected);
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
			else verified = id;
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

	async function toggle(value: boolean) {
		open = value;
		await tick();
		(value ? input : triggers[ask.id])?.focus();
	}

	/** 열어 둔 채 다른 일을 고르면 쓰던 글에 첫 줄만 바꾼다. */
	function choose(next: Ask) {
		const same = open && ask.id === next.id;
		draft.ask = next.id;
		void toggle(!same);
	}

	async function send() {
		if (!enabled || draft.saving || !wording.trim()) return;
		const { text } = draft;
		const sent = wording;
		draft.saving = true;
		draft.error = '';
		draft.saved = '';
		const result = await client.create({ deck: null, target, text: sent });
		draft.saving = false;
		if (!result.ok) {
			draft.error = result.message + (result.unknown ? ' 다시 보내기 전에 요청 목록을 확인하세요.' : '');
			return;
		}
		draft.saved = result.request.id;
		if (draft.text === text) {
			draft.text = '';
			if (open && input?.isConnected) {
				if (input.form?.contains(document.activeElement) || document.activeElement === document.body) await toggle(false);
				else open = false;
			}
		}
	}

	function escape(event: KeyboardEvent) {
		if (event.key === 'Escape' && !event.isComposing && !event.defaultPrevented && open &&
			event.target instanceof Element && event.target.closest('[data-reference-request]')) {
			event.preventDefault();
			event.stopPropagation();
			void toggle(false);
		}
	}
</script>

<svelte:window onkeydowncapture={escape} />

<section class="min-w-0 max-w-xl space-y-2 wrap-anywhere" aria-label={reference + ' 요청'} data-reference-request={reference}>
	<div class="flex flex-wrap items-center gap-2">
		{#each asks as entry (entry.id)}
			<!-- 묶음은 테마의 재료로 모은다. 작성하는 동안에는 보내는 단추만 채운다. -->
			<Button variant={'set' in target && entry.id === 'theme' && !open ? 'default' : 'outline'} class={touch} bind:ref={triggers[entry.id]}
				aria-expanded={open && ask.id === entry.id} onclick={() => choose(entry)} disabled={!enabled && !draft.text && !open}>{entry.action}</Button>
		{/each}
		<span class="text-xs text-muted-foreground">{reference}</span>
	</div>
	{#if open}
		<form class="space-y-2" onsubmit={(event) => { event.preventDefault(); void send(); }}>
			<div class="grid gap-1">
				<label class="font-medium" for={uid + '-text'}>요청 글</label>
				{#if ask.line}<p id={uid + '-line'} data-request-line>{ask.line}</p>{/if}
				<Textarea id={uid + '-text'} class="max-h-48 resize-y" aria-describedby={ask.line ? uid + '-line' : undefined}
					placeholder={ask.line ? '더 바라는 점이 있으면 이어서 적어 주세요.' : undefined} bind:ref={input} bind:value={draft.text} readonly={!enabled} />
			</div>
			<div class="flex justify-end gap-2">
				<Button variant="ghost" class={touch} onclick={() => toggle(false)}>취소</Button>
				<Button type="submit" class={touch} disabled={!enabled || draft.saving || !wording.trim()}>{draft.saving ? '저장 중' : '요청 남기기'}</Button>
			</div>
		</form>
	{/if}
	{#if draft.error || snapshot.error || snapshot.disconnected}
		<p role="alert">{draft.error || snapshot.error || '요청 알림에 다시 연결하고 있습니다.'}
			{#if snapshot.error}<Button variant="outline" onclick={() => client.refresh()}>요청 다시 불러오기</Button>{/if}
		</p>
	{/if}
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
</section>
