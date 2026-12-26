<script lang="ts">
	import { onMount } from 'svelte';
	import { resolve } from '$app/paths';
	import { Tabs } from 'bits-ui';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import ClockIcon from '@lucide/svelte/icons/clock';
	import HistoryIcon from '@lucide/svelte/icons/history';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import XIcon from '@lucide/svelte/icons/x';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import CleanupHistory from './CleanupHistory.svelte';
	import { FIRST_CHECK_DELAY } from './first-check.client.ts';
	import { requestSyncStatus } from './sync-status.client.ts';
	import { syncExplanation, syncNextStep } from './sync-status-copy.client.ts';
	import type { SyncSnapshot } from './sync-status.wire.ts';

	let {
		visible = $bindable(false),
		reviewAction,
		onreview,
		onfallback
	}: { visible?: boolean; reviewAction: string | null; onreview: () => void; onfallback: () => void } = $props();

	const url = resolve('/') + 'api/hub/sync';
	const date = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'medium', hourCycle: 'h23' });

	let snapshot = $state.raw<SyncSnapshot | null>(null);
	let reading = $state(false);
	let posting = $state(false);
	let readFailed = $state(false);
	let responseLost = $state(false);
	// 시한이 지나도록 답이 없는 POST가 있다. 도는지, 끝났는지, 닿지 않았는지는 다음에 읽은 상태로 가린다.
	let late = $state(false);
	let open = $state(false);
	let tab = $state('sync');
	let title: HTMLElement | null = $state(null);
	let origin: HTMLElement | null = null;
	let syncTrigger: HTMLButtonElement | null = $state(null);
	let cleanupTrigger: HTMLButtonElement | null = $state(null);
	let reviewOnClose = false;
	let controller: AbortController | null = null;
	let lastRead = -Infinity;
	let mounted = false;
	let unavailable = false;

	const sync = $derived(snapshot?.sync);
	const cleanup = $derived(snapshot?.cleanup);
	const report = $derived(sync?.report);
	const running = $derived(posting || (late && !readFailed) || sync?.running === true);
	const blocked = $derived(snapshot?.writeBlocked === true || reviewAction !== null);
	const warning = $derived(report?.state === 'stopped' || report?.state === 'unpublished');
	const label = $derived(report?.state === 'unpublished' ? '올리지 못함'
		: report?.state === 'stopped' ? '동기화 멈춤'
		: running ? '동기화 중'
		: report?.state === 'synced' ? '동기화됨' : '동기화 대기');
	const retryDisabled = $derived(running || readFailed || blocked || report?.retry === 'land' || report?.retry === 'recover');

	$effect(() => {
		visible = Boolean(sync || cleanup);
	});

	/**
	 * The active GET or POST owns the snapshot. Starting a POST supersedes any prior GET.
	 * 첫 동기화는 매체를 모두 받느라 몇 분씩 걸리고 POST는 회차가 끝나야 답한다. 시한이 지났다고 응답을 잃은 것은 아니므로 상태를 이어
	 * 읽고, 회차가 돌고 있지도 끝나지도 않았을 때만 잃었다고 알린다.
	 */
	async function refresh(method: 'GET' | 'POST' = 'GET') {
		if (!mounted || unavailable || posting || (method === 'GET' && reading)) return;
		if (method === 'POST' && retryDisabled) return;
		controller?.abort();
		const request = new AbortController();
		controller = request;
		reading = method === 'GET';
		posting = method === 'POST';
		if (posting) responseLost = false;
		lastRead = performance.now();
		const limit = AbortSignal.timeout(10_000);
		try {
			const next = await requestSyncStatus(url, method, AbortSignal.any([request.signal, limit]));
			if (request.signal.aborted) return;
			const focused = document.activeElement;
			// 응답을 잃은 뒤에 동기화가 끝났으면 그 알림은 지난 일이다.
			if (next?.sync?.lastSyncedAt !== sync?.lastSyncedAt) responseLost = false;
			else if (late && !next?.sync?.running) responseLost = true;
			late = false;
			snapshot = next;
			readFailed = false;
			unavailable = next === null;
			if (!next?.sync && !next?.cleanup) {
				if (open) open = false;
				else if (focused === syncTrigger || focused === cleanupTrigger) onfallback();
			} else if (tab === 'cleanup' && !next.cleanup) {
				tab = 'sync';
				if (open) title?.focus();
				else if (focused === cleanupTrigger) (syncTrigger ?? cleanupTrigger)?.focus();
			} else if (tab === 'sync' && !next.sync) {
				tab = 'cleanup';
				if (open) title?.focus();
				else if (focused === syncTrigger) (cleanupTrigger ?? syncTrigger)?.focus();
			}
		} catch {
			if (request.signal.aborted) return;
			if (method === 'POST' && limit.aborted) {
				late = true;
				return;
			}
			readFailed = true;
			if (method === 'POST') responseLost = true;
		} finally {
			if (controller === request) {
				controller = null;
				reading = false;
				posting = false;
				if (method === 'POST' && (late || responseLost)) void refresh();
			}
		}
	}

	onMount(() => {
		mounted = true;
		const check = () => {
			if (document.visibilityState === 'visible') void refresh();
		};
		const timer = window.setInterval(() => {
			if (performance.now() - lastRead >= (open || running ? 2_000 : 15_000)) check();
		}, 2_000);
		const first = window.setTimeout(() => {
			if (lastRead === -Infinity) check();
		}, FIRST_CHECK_DELAY);
		window.addEventListener('focus', check);
		document.addEventListener('visibilitychange', check);
		return () => {
			mounted = false;
			window.clearTimeout(first);
			window.clearInterval(timer);
			window.removeEventListener('focus', check);
			document.removeEventListener('visibilitychange', check);
			controller?.abort();
		};
	});

	/** Give focus back to the actual opener, or hand it to the existing write-review flow. */
	function restoreFocus(event: Event) {
		event.preventDefault();
		if (!mounted) return;
		if (reviewOnClose) {
			reviewOnClose = false;
			onreview();
		} else if (origin?.isConnected) origin.focus();
		else if (syncTrigger || cleanupTrigger) (syncTrigger ?? cleanupTrigger)?.focus();
		else onfallback();
	}

	function show(next: string, event: MouseEvent) {
		origin = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
		tab = next;
		open = true;
		void refresh();
	}

	const tabClass = 'rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground focus-visible:outline-ring data-[state=active]:bg-background data-[state=active]:text-foreground';
</script>

{#if sync || cleanup}
	<div data-testid="sync-controls" class="ml-auto flex shrink-0 items-center gap-1">
		{#if sync}
			<Button bind:ref={syncTrigger} variant="outline"
				class="shrink-0 max-sm:h-8 {warning ? 'border-warning/30 bg-warning/5 text-warning hover:text-warning' : ''}"
				aria-label={`${label}, 동기화 상태`} aria-haspopup="dialog" onclick={(event) => show('sync', event)}>
				{#if warning}<TriangleAlertIcon aria-hidden="true" />
				{:else if running || !report}<ClockIcon aria-hidden="true" />
				{:else}<CircleCheckIcon aria-hidden="true" />{/if}
				{label}
			</Button>
			<span class="sr-only" role="status">{label}{running && warning ? ' · 다시 시도 중' : ''}</span>
		{/if}
		{#if cleanup}
			<Button bind:ref={cleanupTrigger} variant="outline" size="icon" class="max-sm:size-8"
				title="정리 기록" aria-label="정리 기록" aria-haspopup="dialog" onclick={(event) => show('cleanup', event)}>
				<HistoryIcon aria-hidden="true" />
			</Button>
		{/if}
	</div>
{/if}

{#snippet details()}
	<div class="space-y-2 wrap-anywhere">
		<h3 class="text-sm font-semibold">{label}</h3>
		<p>{syncExplanation(report)}</p>
		{#if report?.retry === 'land' && report.experiment}
			<p>충돌을 풀 실험 <bdi class="font-mono">{report.experiment}</bdi></p>
		{/if}
		{#if warning && !blocked}
			<p class="text-muted-foreground">이 기기에서 라이브 저장과 실험 반영을 계속할 수 있습니다.</p>
		{/if}
		{#if report && syncNextStep[report.retry]}
			<p class="text-muted-foreground">{syncNextStep[report.retry]}</p>
		{/if}
		{#if sync?.lastSyncedAt}
			<p class="tabular-nums text-muted-foreground">마지막 동기화 <time datetime={sync.lastSyncedAt}>{date.format(new Date(sync.lastSyncedAt))}</time> (한국 시간)</p>
		{/if}
		<Button variant="outline" size="sm" class="aria-disabled:opacity-60" aria-disabled={retryDisabled} onclick={() => void refresh('POST')}>
			{running ? '동기화 중' : '지금 동기화'}
		</Button>
	</div>
{/snippet}

<Dialog.Root bind:open>
	<Dialog.Content showCloseButton={false} class="max-h-[calc(100dvh-1.5rem)] max-w-[calc(100%-1.5rem)] gap-3 overflow-y-auto shadow-lg ring-border sm:max-w-156"
		data-testid="sync-dialog"
		onOpenAutoFocus={(event) => { event.preventDefault(); title?.focus(); }}
		onCloseAutoFocus={restoreFocus}>
		<Dialog.Header class="gap-1 pr-10">
			<Dialog.Title bind:ref={title} tabindex={-1} class="text-base focus-visible:outline-ring">라이브 상태</Dialog.Title>
			<Dialog.Description class="sr-only">{sync && cleanup ? '원격 동기화 상태와 이 기기의 정리 기록을 확인합니다.' : sync ? '원격 동기화 상태를 확인합니다.' : '이 기기의 정리 기록을 확인합니다.'}</Dialog.Description>
		</Dialog.Header>
		<Button variant="ghost" size="icon-sm" aria-label="라이브 상태 닫기" class="absolute right-2 top-2" onclick={() => (open = false)}><XIcon aria-hidden="true" /></Button>

		{#if blocked}
			<section aria-label="라이브 쓰기 제한" class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-warning/30 bg-warning/5 p-3">
				<p class="min-w-0 flex-1 text-xs">현재 라이브 저장과 실험 반영이 중지되었습니다.</p>
				<Button variant="outline" size="sm" onclick={() => { reviewOnClose = true; open = false; }}>
					{reviewAction ?? '쓰기 상태 확인'}
				</Button>
			</section>
		{/if}

		{#if responseLost || readFailed}
			<div class="space-y-2 rounded-md border border-warning/30 bg-warning/5 p-3">
				<p role="status">
					{#if readFailed}최신 상태를 확인하지 못했습니다. 마지막으로 확인한 상태를 표시합니다.
					{:else}동기화 요청의 응답을 받지 못했습니다. 서버에서 다시 읽은 상태를 표시합니다.{/if}
				</p>
				{#if readFailed}
					<Button variant="outline" size="sm" aria-disabled={reading} onclick={() => void refresh()}>상태 다시 읽기</Button>
				{/if}
			</div>
		{/if}

		{#if sync && cleanup}
			<Tabs.Root bind:value={tab} class="min-w-0">
				<Tabs.List aria-label="라이브 상태" class="mb-3 inline-flex flex-wrap gap-1 rounded-md bg-muted p-1">
					<Tabs.Trigger value="sync" class={tabClass}>동기화</Tabs.Trigger>
					<Tabs.Trigger value="cleanup" class={tabClass}>정리 기록</Tabs.Trigger>
				</Tabs.List>
				<Tabs.Content value="sync" class="min-w-0 focus-visible:outline-ring">{@render details()}</Tabs.Content>
				<Tabs.Content value="cleanup" class="min-w-0 focus-visible:outline-ring"><CleanupHistory entries={cleanup.entries} /></Tabs.Content>
			</Tabs.Root>
		{:else if sync}
			{@render details()}
		{:else if cleanup}
			<CleanupHistory entries={cleanup.entries} />
		{/if}
	</Dialog.Content>
</Dialog.Root>
