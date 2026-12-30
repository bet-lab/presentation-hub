<script module lang="ts">
	import { createContext } from 'svelte';
	import type { RequestRow } from './request.client.ts';

	/** 옆이나 아래에 열린 상세 모두 목록의 전체 복사와 같은 판에서 고른다. */
	const [copyable, provideCopyable] = createContext<{ includes(row: RequestRow): boolean; readonly disabled: boolean }>();
	export { provideCopyable };
</script>

<script lang="ts">
	import { tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { Button, buttonVariants } from '$hub-ui/ui/button/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { pointRequestHref, relatedSearch, requestDay, statusNames, targetHref, type ReplyDraft } from './list.client.ts';
	import MarkNumber from './MarkNumber.svelte';
	import TargetData from './TargetData.svelte';
	import { canOpenTarget, placeName, placePicture, positionNotice } from './place.client.ts';
	import { seen } from './replies.svelte.ts';
	import type { RequestClient } from './request.client.ts';
	import AskAgent from './AskAgent.svelte';

	const uid = $props.id();
	const copy = copyable();
	/** 손가락으로 누르는 화면에서는 단추를 44px로 키운다. */
	const touch = '[@media(hover:none)]:min-h-11';
	let { row, author, context, client, writable, canCreate, drafts, pictures, remove, close }: {
		row: RequestRow;
		author: string;
		context: string;
		client: RequestClient;
		writable: boolean;
		canCreate: boolean;
		drafts: Map<string, ReplyDraft>;
		pictures: { generation: string | null; revision: number };
		remove: (row: RequestRow) => void;
		close?: () => void;
	} = $props();
	const base = resolve('/').slice(0, -1);
	const href = $derived(targetHref(row, base));
	const point = $derived(pointRequestHref(row, base, canCreate));
	const source = $derived(row.request && relatedSearch(row.request.text));
	const related = $derived(row.request && !('set' in row.request.target || 'library' in row.request.target) ? targetHref(row, base, 'related') : null);
	const picture = $derived(placePicture(row, { base, ...pictures }));
	const notice = $derived(canOpenTarget(row) && row.issues.length <= 1 && positionNotice(row));
	let failed = $state<string>();
	const editing = $derived(drafts.get(row.file));
	/** 보낼 글이 있고 그 사이 다른 변경이 오지 않았다. */
	const ready = $derived(!!editing && !editing.saving && editing.row.etag === row.etag &&
		(editing.more !== null ? editing.more.trim() !== '' : editing.status !== 'done' || editing.reply.trim() !== ''));
	let message = $state('');
	let editButton = $state<HTMLButtonElement | null>(null);
	let field = $state<HTMLSelectElement | null>(null);
	let ask = $state<HTMLTextAreaElement | null>(null);

	/** again이면 답을 받은 요청에 더 필요한 점을 이어 적어 다시 연다. */
	async function edit(again = false) {
		if (!row.request) return;
		const draft: ReplyDraft = $state({
			row, status: again ? 'open' : row.request.status, reply: row.request.reply ?? '', more: again ? '' : null, saving: false, error: ''
		});
		drafts.set(row.file, draft);
		message = '';
		await tick();
		(again ? ask : field)?.focus();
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
		if (!draft || !ready || !writable) return;
		const { status, reply, more } = draft;
		draft.saving = true;
		draft.error = '';
		const result = await client.update(draft.row, status === 'done' ? { status, reply } : more !== null ? { status: 'open', more } : { status });
		draft.saving = false;
		if (result.ok) await finish(draft, more === null ? '저장했습니다.' : '다시 열었습니다.');
		else draft.error = result.message;
	}
</script>

<section class={['min-w-0 p-4 break-words', close ? 'space-y-4' : 'space-y-3']} aria-label="요청 내용" data-request-detail={row.id ?? row.file}>
	<div class="flex items-start justify-between gap-2">
		<div class="min-w-0">
			<h3 tabindex="-1" class="text-base font-semibold focus-visible:ring-2 focus-visible:ring-ring" data-detail-heading>
				{row.request ? placeName(row, 'heading') : '요청 파일 확인 필요'}
			</h3>
			{#if row.request}
				<p class="mt-1 text-xs text-muted-foreground" aria-live="polite">
					{context}{#if !row.lastEditor} · 요청자 {author}{/if} · {statusNames[row.request.status]} · <time class="whitespace-nowrap" datetime={row.request.at}>{requestDay(row.request.at)}</time>
					{#if row.lastEditor}
						<span class="block">요청자 {author} · <span class="inline-block max-w-full align-top">마지막 수정 {row.lastEditor.name}</span></span>
					{/if}
				</p>
			{:else}
				<p class="mt-1 text-xs text-muted-foreground">{context} · 요청자 {author}</p>
			{/if}
		</div>
		{#if close}<Button variant="ghost" class={touch} onclick={close}>닫기</Button>{/if}
	</div>
	{#if notice}
		<p class="text-xs text-warning" data-request-issue>{notice}</p>
	{:else}
		{#each row.issues as issue, i (i)}
			<p class="rounded-md border bg-muted px-3 py-2 text-xs" data-request-issue>{issue.path} {issue.message}</p>
		{/each}
	{/if}
	{#if picture}
		<div class="relative w-full max-w-80 overflow-hidden bg-canvas ring-1 ring-border" style:aspect-ratio={picture.ratio} data-request-picture>
			{#if failed === picture.src}
				<p class="grid size-full place-items-center px-3 text-center text-xs text-muted-foreground">그림을 불러오지 못했습니다.</p>
			{:else}
				<img src={picture.src} alt={placeName(row)} class="size-full object-contain" onerror={() => { failed = picture.src; }} />
				{#each picture.areas ?? [] as area, i (i)}
					<span class="absolute border-2 border-selected ring-1 ring-background" aria-hidden="true" data-request-area={area.label ?? ''}
						style:left={area.x + '%'} style:top={area.y + '%'} style:width={area.w + '%'} style:height={area.h + '%'}>
						{#if area.label}<MarkNumber label={area.label} at={area} />{/if}
					</span>
				{/each}
			{/if}
		</div>
	{/if}
	{#if row.request}
		<div class="space-y-1">
			<h4 class="font-semibold">요청</h4>
			<p class="text-sm leading-relaxed whitespace-pre-wrap" data-request-text>{row.request.text}</p>
		</div>
		<TargetData target={row.request.target} historical={!!notice || row.issues.length > 0} href={(n) => targetHref(row, base, n)} />
		{#if source}
			<a class={['inline-block content-center underline underline-offset-4', touch]} href={row.workspace === null ?
				resolve(`/(hub)/(live)/requests?${source}`) : resolve(`/(hub)/w/[name]/requests?${source}`, { name: row.workspace })}>원래 요청 보기</a>
		{/if}
		{#if row.request.status === 'done'}
			<div class="space-y-1 border-t pt-3" aria-live="polite">
				<h4 class="font-semibold">답변</h4>
				<p class="text-sm leading-relaxed whitespace-pre-wrap" data-request-reply {@attach seen(row)}>{row.request.reply}</p>
			</div>
		{/if}
	{/if}
	{#if copy.includes(row)}<AskAgent workspace={row.workspace} open={[row]} disabled={copy.disabled} />{/if}
	<div class="flex flex-wrap gap-2">
		{#if href}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- targetHref includes the configured base and workspace. -->
			<a class={[buttonVariants({variant:'outline'}), touch]} {href} data-request-target data-sveltekit-preload-data="off">대상 열기</a>
		{/if}
		{#if point && !editing}
			<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- 같은 작업 공간의 원본과 요청 번호를 담은 주소다. -->
			<a class={[buttonVariants({variant:'outline'}), touch]} href={point} data-request-point
				title="원본에서 다른 곳을 가리켜 새 요청 남기기" data-sveltekit-preload-data="off">가리켜 적기</a>
		{/if}
		{#if row.request && row.id && (writable || editing)}
			{#if row.request.status === 'done'}
				<Button variant="outline" class={touch} onclick={() => edit(true)} disabled={!!editing}>다시 열기</Button>
			{/if}
			<Button bind:ref={editButton} variant="ghost" class={touch} onclick={() => edit()} disabled={!!editing}>상태 변경</Button>
			{#if row.request.status === 'open'}
				<Button variant="ghost" class={[touch, 'text-destructive']} onclick={() => remove(row)} disabled={!!editing}>요청 삭제</Button>
			{/if}
		{/if}
	</div>
	{#if editing}
		<form class="space-y-2" onsubmit={save}>
			{#if editing.more !== null}
				<label class="font-semibold" for={uid + '-more'}>더 필요한 점</label>
				<Textarea bind:ref={ask} id={uid + '-more'} aria-describedby={uid + '-more-help'} bind:value={editing.more} disabled={editing.saving} required />
				<p id={uid + '-more-help'} class="text-xs text-muted-foreground">대상과 번호는 그대로 두고 이전 답과 함께 요청 글 아래에 붙습니다.</p>
				{#if related && !editing.saving}
					<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- targetHref가 현재 작업 공간과 원래 요청으로 조립한 주소다. -->
					<a class={['inline-block content-center underline underline-offset-4', touch]} href={related} data-sveltekit-preload-data="off">다른 대상에 새 요청 남기기</a>
				{/if}
			{:else}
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
			{/if}
			{#if editing.row.etag !== row.etag}
				<p role="alert">다른 변경이 도착했습니다. 최신 내용을 확인한 뒤 다시 편집하세요.</p>
			{/if}
			<Button type="submit" class={touch} disabled={!writable || !ready}>{editing.more === null ? '저장' : '다시 열기'}</Button>
			<Button type="button" variant="ghost" class={touch} disabled={editing.saving} onclick={() => finish(editing, '')}>취소</Button>
		</form>
	{/if}
	{#if editing?.error || message}<p role="status">{editing?.error || message}</p>{/if}
	<details open={row.issues.length > 0 && !notice} class="text-xs">
		<summary class="cursor-pointer text-muted-foreground">원문</summary>
		<p class="my-2">{row.file}</p>
		<pre class="whitespace-pre-wrap" data-request-raw>{row.raw}</pre>
	</details>
</section>
