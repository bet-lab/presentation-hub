<script lang="ts">
	import { tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { Button, buttonVariants } from '$hub-ui/ui/button/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import { statusNames, targetHref, targetName } from './list.client.ts';
	import type { RequestClient, RequestRow } from './request.client.ts';
	import type { RequestJson } from './request.wire.ts';

	let { row, client, writable, close }: {
		row: RequestRow;
		client: RequestClient;
		writable: boolean;
		close?: () => void;
	} = $props();
	const href = $derived(targetHref(row, resolve('/').slice(0, -1)));
	let editing = $state.raw<RequestRow>();
	let status = $state<RequestJson['status']>('open');
	let reply = $state('');
	let saving = $state(false);
	let message = $state('');
	let editButton = $state<HTMLButtonElement | null>(null);
	let field = $state<HTMLSelectElement>();

	function edit() {
		if (!row.request) return;
		editing = row;
		status = row.request.status;
		reply = row.request.reply ?? '';
		message = '';
	}
	$effect(() => {
		if (editing) field?.focus();
	});

	async function finish(messageAfter: string) {
		editing = undefined;
		message = messageAfter;
		await tick();
		editButton?.focus();
	}

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (!editing || saving || !writable || (status === 'done' && !reply.trim())) return;
		saving = true;
		const result = await client.update(editing, status === 'done' ? { status, reply } : { status });
		saving = false;
		if (result.ok) await finish('저장했습니다.');
		else message = result.message;
	}
</script>

<section class="min-w-0 space-y-4 p-4 break-words" aria-label="요청 내용" data-request-detail={row.id ?? row.file}>
	<div class="flex items-start justify-between gap-2">
		<div class="min-w-0">
			<h3 tabindex="-1" class="text-base font-semibold focus-visible:ring-2 focus-visible:ring-ring" data-detail-heading>
				{row.request ? targetName(row.request.target) : '요청 파일 확인 필요'}
			</h3>
			{#if row.request}
				<p class="mt-1 text-xs text-muted-foreground" aria-live="polite">
					{row.deck ?? '참고'} · {statusNames[row.request.status]} · <time datetime={row.request.at}>{row.request.at.slice(0, 10)}</time>
				</p>
			{/if}
		</div>
		{#if close}<Button variant="ghost" onclick={close}>닫기</Button>{/if}
	</div>
	{#each row.issues as issue, i (i)}
		<p class="rounded-md border bg-muted px-3 py-2 text-xs" data-request-issue>{issue.path} {issue.message}</p>
	{/each}
	{#if row.request}
		<div class="space-y-1">
			<h4 class="font-semibold">요청</h4>
			<p class="text-sm leading-relaxed whitespace-pre-wrap" data-request-text>{row.request.text}</p>
		</div>
		{#if row.request.status === 'done'}
			<div class="space-y-1 border-t pt-3" aria-live="polite">
				<h4 class="font-semibold">답변</h4>
				<p class="text-sm leading-relaxed whitespace-pre-wrap" data-request-reply>{row.request.reply}</p>
			</div>
		{/if}
	{/if}
	<div class="flex flex-wrap gap-2">
		{#if href}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- targetHref includes the configured base and workspace. -->
			<a class={buttonVariants({variant:'outline'})} {href} data-request-target data-sveltekit-preload-data="off">대상 열기</a>
			{#if writable || editing}
				<Button bind:ref={editButton} variant="ghost" onclick={edit} disabled={!!editing}>상태 변경</Button>
			{/if}
		{/if}
	</div>
	{#if editing}
		<form class="space-y-2" onsubmit={save}>
			<label class="flex items-center gap-2">상태
				<select bind:this={field} bind:value={status} disabled={saving} class="rounded-md border bg-background px-2 py-1">
					{#each Object.entries(statusNames) as [value, label] (value)}<option {value}>{label}</option>{/each}
				</select>
			</label>
			{#if status === 'done'}
				<Textarea aria-label="답변" bind:value={reply} disabled={saving} required />
			{:else if editing.request?.status === 'done'}
				<p>저장하면 기존 답변이 삭제됩니다.</p>
			{/if}
			{#if editing.etag !== row.etag}
				<p role="alert">다른 변경이 도착했습니다. 최신 내용을 확인한 뒤 다시 편집하세요.</p>
			{/if}
			<Button type="submit" disabled={!writable || !href || saving || editing.etag !== row.etag || (status === 'done' && !reply.trim())}>저장</Button>
			<Button type="button" variant="ghost" disabled={saving} onclick={() => finish('')}>취소</Button>
		</form>
	{/if}
	{#if message}<p role="status">{message}</p>{/if}
	<details open={row.issues.length > 0} class="text-xs">
		<summary class="cursor-pointer text-muted-foreground">원문</summary>
		<p class="my-2">{row.file}</p>
		<pre class="whitespace-pre-wrap" data-request-raw>{row.raw}</pre>
	</details>
</section>
