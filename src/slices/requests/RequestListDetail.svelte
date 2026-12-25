<script lang="ts">
	import { tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { Button, buttonVariants } from '$hub-ui/ui/button/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { requestDay, statusNames, targetHref, type ReplyDraft } from './list.client.ts';
	import { groupName, placeName, placePicture } from './place.client.ts';
	import { seen } from './replies.svelte.ts';
	import type { RequestClient, RequestRow } from './request.client.ts';

	let { row, client, writable, drafts, pictures, close }: {
		row: RequestRow;
		client: RequestClient;
		writable: boolean;
		drafts: Map<string, ReplyDraft>;
		pictures: { generation: string | null; revision: number };
		close?: () => void;
	} = $props();
	const base = resolve('/').slice(0, -1);
	const href = $derived(targetHref(row, base));
	const picture = $derived(placePicture(row, { base, ...pictures }));
	let failed = $state<string>();
	const editing = $derived(drafts.get(row.file));
	let message = $state('');
	let editButton = $state<HTMLButtonElement | null>(null);
	let field = $state<HTMLSelectElement | null>(null);

	async function edit() {
		if (!row.request) return;
		const draft: ReplyDraft = $state({ row, status: row.request.status, reply: row.request.reply ?? '', saving: false, error: '' });
		drafts.set(row.file, draft);
		message = '';
		await tick();
		field?.focus();
	}

	async function finish(draft: ReplyDraft, messageAfter: string) {
		// 답을 기다리는 동안 다른 줄로 옮겼거나 같은 줄을 새로 편집했을 수 있다.
		if (drafts.get(draft.row.file) === draft) drafts.delete(draft.row.file);
		message = messageAfter;
		await tick();
		editButton?.focus();
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		const draft = editing;
		if (!draft || draft.saving || !writable || (draft.status === 'done' && !draft.reply.trim())) return;
		const { status, reply } = draft;
		draft.saving = true;
		draft.error = '';
		const result = await client.update(draft.row, status === 'done' ? { status, reply } : { status });
		draft.saving = false;
		if (result.ok) await finish(draft, '저장했습니다.');
		else draft.error = result.message;
	}
</script>

<section class="min-w-0 space-y-4 p-4 break-words" aria-label="요청 내용" data-request-detail={row.id ?? row.file}>
	<div class="flex items-start justify-between gap-2">
		<div class="min-w-0">
			<h3 tabindex="-1" class="text-base font-semibold focus-visible:ring-2 focus-visible:ring-ring" data-detail-heading>
				{row.request ? placeName(row) : '요청 파일 확인 필요'}
			</h3>
			{#if row.request}
				<p class="mt-1 text-xs text-muted-foreground" aria-live="polite">
					{groupName(row)} · {statusNames[row.request.status]} · <time datetime={row.request.at}>{requestDay(row.request.at)}</time>
				</p>
			{/if}
		</div>
		{#if close}<Button variant="ghost" onclick={close}>닫기</Button>{/if}
	</div>
	{#each row.issues as issue, i (i)}
		<p class="rounded-md border bg-muted px-3 py-2 text-xs" data-request-issue>{issue.path} {issue.message}</p>
	{/each}
	{#if picture}
		<div class="relative w-full max-w-80 overflow-hidden bg-canvas ring-1 ring-border" style:aspect-ratio={picture.ratio} data-request-picture>
			{#if failed === picture.src}
				<p class="grid size-full place-items-center px-3 text-center text-xs text-muted-foreground">그림을 불러오지 못했습니다.</p>
			{:else}
				<img src={picture.src} alt={placeName(row)} class="size-full object-contain" onerror={() => { failed = picture.src; }} />
				{#if picture.area}
					<span class="absolute border-2 border-selected ring-1 ring-background" aria-hidden="true" data-request-area
						style:left={picture.area.x + '%'} style:top={picture.area.y + '%'} style:width={picture.area.w + '%'} style:height={picture.area.h + '%'}></span>
				{/if}
			{/if}
		</div>
	{/if}
	{#if row.request}
		<div class="space-y-1">
			<h4 class="font-semibold">요청</h4>
			<p class="text-sm leading-relaxed whitespace-pre-wrap" data-request-text>{row.request.text}</p>
		</div>
		{#if row.request.status === 'done'}
			<div class="space-y-1 border-t pt-3" aria-live="polite">
				<h4 class="font-semibold">답변</h4>
				<p class="text-sm leading-relaxed whitespace-pre-wrap" data-request-reply {@attach seen(row)}>{row.request.reply}</p>
			</div>
		{/if}
	{/if}
	<div class="flex flex-wrap gap-2">
		{#if href}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- targetHref includes the configured base and workspace. -->
			<a class={buttonVariants({variant:'outline'})} {href} data-request-target data-sveltekit-preload-data="off">대상 열기</a>
		{/if}
		{#if row.request && row.id && (writable || editing)}
			<Button bind:ref={editButton} variant="ghost" onclick={edit} disabled={!!editing}>상태 변경</Button>
		{/if}
	</div>
	{#if editing}
		<form class="space-y-2" onsubmit={save}>
			<label class="flex items-center gap-2">상태
				<NativeSelect bind:ref={field} bind:value={editing.status} disabled={editing.saving}>
					{#each Object.entries(statusNames) as [value, label] (value)}<option {value}>{label}</option>{/each}
				</NativeSelect>
			</label>
			{#if editing.status === 'done'}
				<Textarea aria-label="답변" bind:value={editing.reply} disabled={editing.saving} required />
			{:else if editing.row.request?.status === 'done'}
				<p>저장하면 기존 답변이 삭제됩니다.</p>
			{/if}
			{#if editing.row.etag !== row.etag}
				<p role="alert">다른 변경이 도착했습니다. 최신 내용을 확인한 뒤 다시 편집하세요.</p>
			{/if}
			<Button type="submit" disabled={!writable || editing.saving || editing.row.etag !== row.etag ||
				(editing.status === 'done' && !editing.reply.trim())}>저장</Button>
			<Button type="button" variant="ghost" disabled={editing.saving} onclick={() => finish(editing, '')}>취소</Button>
		</form>
	{/if}
	{#if editing?.error || message}<p role="status">{editing?.error || message}</p>{/if}
	<details open={row.issues.length > 0} class="text-xs">
		<summary class="cursor-pointer text-muted-foreground">원문</summary>
		<p class="my-2">{row.file}</p>
		<pre class="whitespace-pre-wrap" data-request-raw>{row.raw}</pre>
	</details>
</section>
