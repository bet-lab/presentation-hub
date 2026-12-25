<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import { seen } from './replies.svelte.ts';
	import type { RequestClient, RequestState } from './request.client.ts';
	import { formatReference, type ReferenceTargetJson } from './request.wire.ts';
	import { referenceRequests, referenceSearch, type ReferenceDraft } from './reference-request.client.ts';

	let { client, snapshot, reference, target, linked, writable, drafts, draftKey }: {
		client: RequestClient; snapshot: RequestState; reference: string; target: ReferenceTargetJson;
		linked: string | null; writable: boolean; drafts: Map<string, ReferenceDraft>; draftKey: string;
	} = $props();
	const draft = $state<ReferenceDraft>(untrack(() => drafts.get(draftKey) ?? {
		workspace: snapshot.workspace, text: '', saving: false, error: '', saved: ''
	}));
	untrack(() => drafts.set(draftKey, draft));
	let open = $state(false);
	let trigger = $state<HTMLButtonElement | null>(null);
	let input = $state<HTMLTextAreaElement | null>(null);
	const answer = (id: string) => snapshot.requests.find((row) => row.deck === null && row.id === id);
	let verified = $state('');
	let retry = $state(0);
	let problem = $state('');
	const enabled = $derived(writable && snapshot.writable && !snapshot.disconnected);
	const rows = $derived(referenceRequests(snapshot, reference));
	const action = $derived('theme' in target ? '이 테마 고쳐 줘' : '이런 장면 만들어 줘');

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
		(value ? input : trigger)?.focus();
	}

	async function send() {
		if (!enabled || draft.saving || !draft.text.trim()) return;
		const text = draft.text;
		draft.saving = true;
		draft.error = '';
		draft.saved = '';
		const result = await client.create({ deck: null, target, text });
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
		<Button variant="outline" bind:ref={trigger} aria-expanded={open} onclick={() => toggle(!open)}
			disabled={!enabled && !draft.text && !open}>{action}</Button>
		<span class="text-xs text-muted-foreground">{reference}</span>
	</div>
	{#if open}
		<form class="space-y-2" onsubmit={(event) => { event.preventDefault(); void send(); }}>
			<label class="grid gap-1 font-medium">요청 글
				<Textarea class="max-h-48 resize-y font-normal" bind:ref={input} bind:value={draft.text} readonly={!enabled} />
			</label>
			<div class="flex justify-end gap-2">
				<Button variant="ghost" onclick={() => toggle(false)}>취소</Button>
				<Button type="submit" disabled={!enabled || draft.saving || !draft.text.trim()}>{draft.saving ? '저장 중' : '요청 남기기'}</Button>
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
		<p role="status">요청을 남겼습니다. 목록을 다시 불러오면 확인할 수 있습니다.</p>
	{/if}
	<div aria-live="polite" class="divide-y divide-border">
		{#each rows as row (row.id)}
			{#if row.id !== linked || verified === linked}
				<article id={'request-' + row.id} class={['space-y-1 py-2', row.id === verified && 'bg-muted px-2']}>
					<div class="flex flex-wrap items-center justify-between gap-1">
						<strong>{row.status === 'done' ? '완료' : row.status === 'doing' ? '진행 중' : '열림'}</strong>
						<Button variant="link" href={referenceSearch(target, row.id)} target="_blank" rel="noopener noreferrer" class="px-0 underline">새 탭에서 보기</Button>
					</div>
					<p class="whitespace-pre-wrap">{row.text}</p>
					{#if row.status === 'done'}
						{@const entry = answer(row.id)}
						<p class="whitespace-pre-wrap" {@attach entry && seen(entry)}><strong>답변</strong> {row.reply}</p>
					{/if}
				</article>
			{/if}
		{/each}
	</div>
</section>
