<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { Tabs } from 'bits-ui';
	import CircleCheckIcon from '@lucide/svelte/icons/circle-check';
	import CircleQuestionMarkIcon from '@lucide/svelte/icons/circle-question-mark';
	import ClockIcon from '@lucide/svelte/icons/clock';
	import LoaderCircleIcon from '@lucide/svelte/icons/loader-circle';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import CleanupHistory from './CleanupHistory.svelte';
	import { FIRST_CHECK_DELAY } from './first-check.client.ts';
	import { requestSyncStatus } from './sync-status.client.ts';
	import { checkReason, syncExplanation, syncNextStep } from './sync-status-copy.client.ts';
	import type { SyncSnapshot } from './sync-status.wire.ts';

	let {
		openEvents,
		reviewAction,
		onreview,
		onresolve,
		onfallback
	}: {
		openEvents?: (url: string) => import('./editor-entry.client.ts').Events;
		reviewAction: string | null;
		onreview: () => void;
		/** 동기화를 멈춘 충돌을 풀 실험의 관리 창을 연다 */
		onresolve: (experiment: string) => void;
		onfallback: () => void;
	} = $props();

	const url = resolve('/') + 'api/hub/sync';
	const CLEANUP = '보관 기한이 지난 파일을 허브가 이 기기에서 자동으로 삭제한 기록입니다. 지금 쓰는 덱과 실험은 삭제하지 않습니다.';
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
	let resolveOnClose: string | null = null;
	let controller: AbortController | null = null;
	let lastRead = -Infinity;
	let mounted = false;
	let unavailable = false;
	let notified = false;

	const sync = $derived(snapshot?.sync);
	const cleanup = $derived(snapshot?.cleanup);
	const report = $derived(sync?.report);
	const running = $derived(posting || (late && !readFailed) || sync?.running === true);
	const blocked = $derived(snapshot?.writeBlocked === true || reviewAction !== null);
	const warning = $derived(report?.state === 'stopped' || report?.state === 'unpublished');
	/** 이 실험에서 충돌을 풀고 라이브에 합칠 때까지 동기화를 다시 시작하지 않는다 */
	const conflict = $derived(report?.retry === 'land' ? report.experiment : null);
	const label = $derived(sync?.pending === null ? '확인 못함'
		: report?.state === 'unpublished' ? '올리지 못함'
		: report?.state === 'stopped' ? '동기화 멈춤'
		: sync?.pending ? running ? '보내는 중' : '전송 대기'
		: running ? '동기화 중'
		: report?.state === 'synced' ? '동기화됨' : '동기화 대기');
	const header = $derived(readFailed ? '확인 못함' : label);
	const checks = $derived(report?.problem === 'validation' ? report.checks : undefined);
	/** 창의 이름은 머리줄의 단추와 같다 */
	const name = $derived(sync ? '동기화 상태' : '정리 기록');
	const retryDisabled = $derived(running || readFailed || sync?.pending === null || blocked || report?.retry === 'land' || report?.retry === 'recover');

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
			const held = !open && focused !== null && (focused === syncTrigger || focused === cleanupTrigger);
			// 응답을 잃은 뒤에 동기화가 끝났으면 그 알림은 지난 일이다.
			if (next?.sync?.lastSyncedAt !== sync?.lastSyncedAt) responseLost = false;
			else if (late && !next?.sync?.running) responseLost = true;
			late = false;
			snapshot = next;
			readFailed = false;
			unavailable = next === null;
			if (!next?.sync && !next?.cleanup) {
				if (open) open = false;
				else if (held) onfallback();
				return;
			}
			if (tab === 'cleanup' ? !next.cleanup : !next.sync) {
				tab = next.sync ? 'sync' : 'cleanup';
				if (open) title?.focus();
			}
			// 동기화가 켜지거나 꺼지면 머리줄의 단추가 바뀐다. 초점을 새 단추로 옮긴다
			if (held) {
				await tick();
				if (!focused.isConnected) (syncTrigger ?? cleanupTrigger)?.focus();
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
				if (method === 'POST' && (late || responseLost || notified)) {
					notified = false;
					void refresh();
				}
			}
		}
	}

	// 구독 전에 지나간 저장은 연결이 열리면 확인한다. 앞서 시작한 GET은 새 저장의 결과를 덮을 수 없다.
	const subscribed = $derived(sync?.pending !== undefined);
	$effect(() => {
		if (!subscribed || !openEvents) return;
		const events = openEvents(resolve('/events'));
		const update = () => {
			if (document.visibilityState !== 'visible') return;
			if (posting) {
				notified = true;
				return;
			}
			controller?.abort();
			reading = false;
			void refresh();
		};
		events.addEventListener('open', update);
		events.addEventListener('sync', update);
		return () => events.close();
	});

	onMount(() => {
		mounted = true;
		const check = () => {
			if (document.visibilityState === 'visible') void refresh();
		};
		const timer = window.setInterval(() => {
			if (performance.now() - lastRead >= (open || running || readFailed || sync?.pending === null || (sync?.pending && !warning) ? 2_000 : 15_000)) check();
		}, 2_000);
		const first = window.setTimeout(() => {
			if (lastRead === -Infinity) check();
		}, FIRST_CHECK_DELAY);
		window.addEventListener('online', check);
		window.addEventListener('focus', check);
		document.addEventListener('visibilitychange', check);
		return () => {
			mounted = false;
			window.clearTimeout(first);
			window.clearInterval(timer);
			window.removeEventListener('online', check);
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
		} else if (resolveOnClose !== null) {
			const experiment = resolveOnClose;
			resolveOnClose = null;
			onresolve(experiment);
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

	const tabClass = 'touch-target rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground focus-visible:outline-ring data-[state=active]:bg-background data-[state=active]:text-foreground';
</script>

{#if sync || cleanup}
	<div data-testid="sync-controls" class="flex shrink-0 items-center gap-1">
		{#if sync}
			<Button bind:ref={syncTrigger} variant="outline"
				class="touch-target shrink-0 max-[359px]:px-1.5 {!readFailed && warning ? 'border-warning/30 bg-warning/5 text-warning hover:text-warning' : ''}"
				aria-label={`${header}, 동기화 상태`} aria-haspopup="dialog" onclick={(event) => show('sync', event)}>
				{#if readFailed || sync.pending === null}<CircleQuestionMarkIcon aria-hidden="true" />
				{:else if warning}<TriangleAlertIcon aria-hidden="true" />
				{:else if running}<LoaderCircleIcon class="animate-spin motion-reduce:animate-none" aria-hidden="true" />
				{:else if sync.pending || !report}<ClockIcon aria-hidden="true" />
				{:else}<CircleCheckIcon aria-hidden="true" />{/if}
				<!-- 360px보다 좁으면 경로와 겹친다. 이름은 aria-label에 있고 아이콘의 색과 모양으로 멈춤을 가린다 -->
				<span class="max-[359px]:sr-only">{header}</span>
			</Button>
			<span class="sr-only" role="status">{header}{!readFailed && running && warning ? ' · 다시 시도 중' : ''}</span>
		{:else}
			<Button bind:ref={cleanupTrigger} variant="outline" class="touch-target" aria-haspopup="dialog" onclick={(event) => show('cleanup', event)}>정리 기록</Button>
		{/if}
	</div>
{/if}

{#snippet details()}
	<div class="space-y-2 wrap-anywhere">
		<h3 class="text-sm font-semibold">{label}</h3>
		{#if sync?.pending}
			<p>이 기기에 저장한 변경 중 아직 원격에 보내지 않은 내용이 있습니다.</p>
		{/if}
		{#if checks}
			{#if checks.decks.length}<p>원격에서 받은 변경이 덱 검사를 통과하지 못했습니다.</p>{/if}
			<ul class="divide-y rounded-md border px-3">
				{#each checks.decks as issue (issue.deck)}
					<li class="space-y-1 py-2">
						<p><strong>{issue.title ?? issue.deck}</strong>{#if issue.title && issue.title !== issue.deck} <span class="ml-1 text-muted-foreground">({issue.deck})</span>{/if}</p>
						<p>{issue.slide ? issue.slide + '번 슬라이드' : '덱 전체'} · {checkReason[issue.rule]}</p>
						{#if issue.by}<p class="text-muted-foreground">마지막 편집 · {issue.by}</p>{/if}
					</li>
				{/each}
				{#if checks.more}<li class="py-2">외 {checks.more}개 덱에서도 문제가 발견됐습니다.</li>{/if}
			</ul>
			{#if report?.finalTheme}<p>{syncExplanation(report)}</p>{/if}
		{:else if sync?.pending === null}
			<p>라이브에서 아직 보내지 않은 변경이 있는지 확인하지 못했습니다.</p>
		{:else if !sync?.pending || warning}
			<p>{syncExplanation(report)}</p>
		{/if}
		{#if conflict}
			<!-- 손가락으로 누르는 화면에서는 줄 높이를 바꾸지 않고 누르는 자리만 위아래로 넓힌다 -->
			<p>충돌을 풀 실험 <a class="font-mono underline underline-offset-4 [@media(hover:none)]:py-4" href={resolve('/(hub)/w/[name]/decks', { name: conflict })} data-sveltekit-preload-data="false">{conflict}</a></p>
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
		{#if sync?.pending === null && !readFailed}
			<Button variant="outline" class="touch-target" aria-disabled={reading} onclick={() => void refresh()}>상태 다시 확인</Button>
		{:else if conflict && blocked}
			<p>라이브 쓰기가 멈춰 있어 아직 충돌을 풀 수 없습니다. 쓰기부터 다시 여세요.</p>
		{:else if conflict}
			<Button class="[@media(hover:none)]:min-h-11" onclick={() => { resolveOnClose = conflict; open = false; }}>충돌 풀기</Button>
		{:else}
			<Button variant="outline" class="touch-target aria-disabled:opacity-60" aria-disabled={retryDisabled} onclick={() => void refresh('POST')}>
				{running ? '동기화 중' : '지금 동기화'}
			</Button>
		{/if}
	</div>
{/snippet}

<Dialog.Root bind:open>
	<Dialog.Content class="max-h-[calc(100dvh-1.5rem)] max-w-[calc(100%-1.5rem)] gap-3 overflow-y-auto shadow-lg ring-border sm:max-w-156"
		data-testid="sync-dialog"
		onOpenAutoFocus={(event) => { event.preventDefault(); title?.focus(); }}
		onCloseAutoFocus={restoreFocus}>
		<Dialog.Header>
			<Dialog.Title bind:ref={title} tabindex={-1} class="outline-none">{name}</Dialog.Title>
			<Dialog.Description class={sync ? 'sr-only' : ''}>{sync ? cleanup ? '원격 동기화 상태와 이 기기의 정리 기록을 확인합니다.' : '원격 동기화 상태를 확인합니다.' : CLEANUP}</Dialog.Description>
		</Dialog.Header>

		{#if blocked}
			<section aria-label="라이브 쓰기 제한" class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-warning/30 bg-warning/5 p-3">
				<p class="min-w-0 flex-1 text-xs">현재 라이브 저장과 실험 반영이 중지되었습니다.</p>
				<Button variant="outline" onclick={() => { reviewOnClose = true; open = false; }}>
					{reviewAction ?? '쓰기 상태 확인'}
				</Button>
			</section>
		{/if}

		{#if responseLost || readFailed}
			<div class="space-y-2 rounded-md border border-warning/30 bg-warning/5 p-3">
				<p role="status">
					{#if readFailed}최신 상태를 확인하지 못했습니다. 마지막으로 확인한 상태를 표시합니다.
					{:else}동기화 요청의 응답을 받지 못했습니다. 서버에서 다시 확인한 상태를 표시합니다.{/if}
				</p>
				{#if readFailed}
					<Button variant="outline" class="touch-target" aria-disabled={reading} onclick={() => void refresh()}>상태 다시 확인</Button>
				{/if}
			</div>
		{/if}

		{#if sync && cleanup}
			<Tabs.Root bind:value={tab} class="min-w-0">
				<Tabs.List aria-label="동기화 상태와 정리 기록" class="mb-3 inline-flex flex-wrap gap-1 rounded-md bg-muted p-1">
					<Tabs.Trigger value="sync" class={tabClass}>동기화</Tabs.Trigger>
					<Tabs.Trigger value="cleanup" class={tabClass}>정리 기록</Tabs.Trigger>
				</Tabs.List>
				<Tabs.Content value="sync" class="min-w-0 focus-visible:outline-ring">{@render details()}</Tabs.Content>
				<Tabs.Content value="cleanup" class="min-w-0 focus-visible:outline-ring">
					<p class="mb-2 text-muted-foreground">{CLEANUP}</p>
					<CleanupHistory entries={cleanup.entries} />
				</Tabs.Content>
			</Tabs.Root>
		{:else if sync}
			{@render details()}
		{:else if cleanup}
			<CleanupHistory entries={cleanup.entries} />
		{/if}
	</Dialog.Content>
</Dialog.Root>
