<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { resolve } from '$app/paths';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import XIcon from '@lucide/svelte/icons/x';
	import { toast } from 'svelte-sonner';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import { scrollFocus } from './scroll-focus.client.ts';
	import { FIRST_CHECK_DELAY } from './first-check.client.ts';
	import { applyWriteReview, loadWriteReview } from './write-review.client.ts';
	import type { WriteAction, WriteReviewJson } from './write-review.wire.ts';
	import WriteReviewFiles from './WriteReviewFiles.svelte';

	let { focusMain, reviewAction = $bindable(null), stopped = $bindable(null) }: {
		focusMain: () => void;
		reviewAction?: string | null;
		/** 마지막으로 읽은 상태에서 쓰기가 멈췄는지다. 상태를 다시 읽지 못한 동안에는 앞 값을 그대로 둔다. */
		stopped?: boolean | null;
	} = $props();

	const url = resolve('/') + 'api/hub/write-review';
	const id = $props.id();
	const pollInterval = 15_000;
	const focusInterval = 1_000;

	let review = $state.raw<WriteReviewJson | null>(null);
	let confirmation = $state.raw<{ action: WriteAction; review: Extract<WriteReviewJson, { state: 'changed' }> } | null>(null);
	let dialogOpen = $state(false);
	let expanded = $state(false);
	let reading = $state(false);
	let applying = $state(false);
	let recheck = $state(false);
	let notice = $state('');
	let unavailable = false;
	// 변경을 처리한 뒤 상태를 확인하지 못했다. 이때만 사람이 다시 확인할 때까지 자동 조회를 멈춘다.
	let unresolved = false;
	let mounted = false;
	let request: AbortController | null = null;
	let lastRead = -Infinity;
	let origin: HTMLElement | null = null;
	let area: HTMLElement | undefined = $state();
	let title: HTMLElement | undefined = $state();
	let heading: HTMLElement | undefined = $state();
	let trigger: HTMLButtonElement | null = $state(null);
	let cancel: HTMLButtonElement | null = $state(null);

	const changed = $derived(review?.state === 'changed' ? review : null);
	const blocked = $derived(review?.state === 'blocked' ? review : null);
	const visible = $derived(changed !== null || blocked !== null || recheck);
	const showFiles = $derived(changed !== null && expanded);

	$effect(() => {
		reviewAction = changed && !recheck ? '변경 검토 열기' : visible ? '쓰기 상태 확인' : null;
	});

	$effect(() => {
		if (review) stopped = changed !== null || blocked !== null;
	});

	/** Move focus from the sync dialog to the existing review, refreshing its state if needed. */
	export async function openFromSync() {
		if (!changed || recheck) await read(true);
		if (changed && !recheck) expanded = true;
		await focusStatus();
	}

	onMount(() => {
		mounted = true;
		const check = () => {
			if (document.visibilityState === 'visible' && !unavailable && !unresolved && performance.now() - lastRead >= focusInterval) {
				void read();
			}
		};
		const first = window.setTimeout(check, FIRST_CHECK_DELAY);
		window.addEventListener('focus', check);
		document.addEventListener('visibilitychange', check);
		const timer = window.setInterval(check, pollInterval);
		return () => {
			mounted = false;
			window.clearTimeout(first);
			window.clearInterval(timer);
			window.removeEventListener('focus', check);
			document.removeEventListener('visibilitychange', check);
			request?.abort();
		};
	});

	async function focusStatus() {
		await tick();
		if (!mounted) return;
		if (visible) (showFiles ? heading : title)?.focus();
		else focusMain();
	}

	async function read(explicit = false, reason: 'stale' | 'resolved' | null = null) {
		if (applying || reading || (request && !explicit)) return;
		request?.abort();
		const controller = new AbortController();
		const timeout = AbortSignal.timeout(10_000);
		request = controller;
		// 자동 조회는 단추를 잠그지 않는다. 잠그면 그 단추에 둔 초점이 사라진다. 그동안 누르면 새 조회가 자동 조회를 대신한다.
		reading = explicit;
		lastRead = performance.now();
		try {
			const next = await loadWriteReview(url, AbortSignal.any([controller.signal, timeout]));
			if (controller.signal.aborted || !mounted) return;
			if (next === null && (recheck || review !== null || reason !== null)) throw new Error('Write review is unavailable');

			const wasFocused = area?.contains(document.activeElement);
			const wasRechecking = recheck;
			const oldTag = changed?.tag;
			const newTag = next?.state === 'changed' ? next.tag : undefined;
			const superseded = oldTag !== undefined && oldTag !== newTag;
			if (superseded && dialogOpen) {
				origin = null;
				dialogOpen = false;
			}
			unavailable = next === null || next.state === 'disabled';
			review = next;
			recheck = false;
			unresolved = false;
			if (oldTag !== newTag || explicit || reason !== null) notice = '';
			if (next?.state !== 'changed') expanded = false;
			if (newTag && (reason === 'stale' || (superseded && reason !== 'resolved'))) {
				notice = '검토 중 파일이 바뀌었습니다. 최신 변경을 확인한 뒤 다시 선택하세요.';
			}
			// 스스로 회복한 탭은 알리지 않는다. 서버를 다시 켤 때마다 열린 탭 모두가 알리게 된다.
			if ((reason === 'stale' || (wasRechecking && explicit)) && next?.state === 'clean') toast.info('현재 검토할 변경이 없습니다.');
			if (reason === 'resolved' && next?.state === 'clean') toast.success('변경을 처리했습니다. 라이브 쓰기를 다시 사용할 수 있습니다.');
			if (reason !== null || explicit || (wasFocused && (superseded || wasRechecking))) await focusStatus();
		} catch {
			if (controller.signal.aborted || !mounted) return;
			// 긴 쓰기 뒤에 줄 선 자동 조회는 알리지 않는다. 다른 실패도 알리기만 하고 다음 주기나 포커스에서 다시 읽는다.
			if (!explicit && timeout.aborted) return;
			unresolved ||= reason !== null;
			stopForRecheck('라이브 상태를 읽지 못했습니다. 현재 상태를 다시 확인하세요.');
			if (reason !== null || explicit) await focusStatus();
		} finally {
			if (request === controller) {
				request = null;
				reading = false;
			}
		}
	}

	function stopForRecheck(message: string) {
		if (dialogOpen) {
			origin = null;
			dialogOpen = false;
		}
		recheck = true;
		notice = message;
	}

	async function toggleReview() {
		expanded = !expanded;
		await tick();
		(expanded ? heading : trigger)?.focus();
	}

	function confirm(action: WriteAction, event: MouseEvent) {
		if (!changed || applying || recheck) return;
		origin = event.currentTarget instanceof HTMLElement ? event.currentTarget : null;
		confirmation = { action, review: changed };
		dialogOpen = true;
	}

	async function submit() {
		const pending = confirmation;
		if (!dialogOpen || !pending || recheck || applying || pending.review.tag !== changed?.tag) return;
		request?.abort();
		request = null;
		reading = false;
		applying = true;
		origin = null;
		dialogOpen = false;
		notice = '';
		try {
			const result = await applyWriteReview(url, pending.action, pending.review.tag);
			if (!mounted) return;
			applying = false;
			if (result.outcome === 'rejected') {
				notice = `검사에 실패했습니다. 변경 파일을 보존했습니다.${result.message ? ` ${result.message}` : ''}`;
				await focusStatus();
			} else {
				await read(true, result.outcome);
			}
		} catch {
			if (!mounted) return;
			applying = false;
			unresolved = true;
			stopForRecheck('처리 결과를 확인하지 못했습니다. 현재 커밋과 파일을 다시 확인하세요.');
			await focusStatus();
		}
	}

	function restoreConfirmationFocus(event: Event) {
		event.preventDefault();
		if (origin?.isConnected) origin.focus();
		else if (mounted) void focusStatus();
	}
</script>

<!-- 빈 상태에서는 공간을 차지하지 않고, 새 쓰기 중지는 초점을 옮기지 않고 알린다. -->
<div class="sr-only" role="status">
	{#if changed}외부 수정으로 쓰기 중지. 변경 파일 {changed.changes.length}개.{:else if blocked}복구 확인이 필요합니다.{/if}
</div>

{#if visible}
	<section bind:this={area} aria-labelledby={id + '-status'} class="w-full max-w-240 px-3 pt-3 sm:px-4">
		<div data-testid="write-review-status" class="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-warning/30 bg-warning/5 px-3 py-2.5">
			<TriangleAlertIcon class="size-4 shrink-0 self-start text-warning" aria-hidden="true" />
			<div class="min-w-0 flex-1 wrap-anywhere">
				<h2 id={id + '-status'} bind:this={title} tabindex="-1" class="text-sm font-semibold focus-visible:outline-ring">
					{blocked ? '복구 확인이 필요합니다' : changed ? '외부 수정으로 쓰기 중지' : '라이브 상태 확인 필요'}
				</h2>
				{#if changed || blocked}
					<p class="mt-0.5 text-xs text-muted-foreground">{(changed ?? blocked)?.message}</p>
				{/if}
			</div>
			{#if changed}
				<Button
					bind:ref={trigger}
					variant="outline"
					class="h-9 bg-background px-3 max-[30rem]:ms-7"
					aria-expanded={expanded}
					aria-controls={id + '-files'}
					onclick={toggleReview}
				>변경 검토</Button>
			{/if}
			{#if blocked || recheck}
				<Button variant="outline" class="h-9 bg-background px-3" disabled={reading} onclick={() => read(true)}>
					{reading ? '확인 중' : '상태 다시 확인'}
				</Button>
			{/if}
		</div>

		{#if notice}
			<p role={recheck || notice.startsWith('검사') ? 'alert' : 'status'} class="mt-3 rounded-md border border-warning/30 bg-warning/5 px-3 py-2 text-xs wrap-anywhere">
				{notice}
			</p>
		{/if}

		{#if changed}
			<section id={id + '-files'} hidden={!showFiles} aria-labelledby={id + '-heading'} class="mt-3 rounded-md border bg-background p-4">
				<div class="flex items-start justify-between gap-3">
					<h3 id={id + '-heading'} bind:this={heading} tabindex="-1" class="scroll-mt-12 text-base font-semibold focus-visible:outline-ring">
						라이브 변경 검토
					</h3>
					<Button variant="ghost" class="size-9" aria-label="변경 검토 닫기" onclick={toggleReview}><XIcon aria-hidden="true" /></Button>
				</div>
				<p class="text-xs text-muted-foreground">변경 파일 {changed.changes.length}개</p>
				{#if showFiles}
					{#key changed.tag}
						<WriteReviewFiles changes={changed.changes} />
					{/key}
				{/if}
				<div class="mt-3.5 flex flex-wrap gap-2">
					<Button class="h-9 px-3 max-[32rem]:h-10" disabled={applying || recheck} onclick={(event) => confirm('accept', event)}>받아들이기</Button>
					<Button variant="outline" class="h-9 border-destructive px-3 text-destructive hover:text-destructive max-[32rem]:h-10" disabled={applying || recheck} onclick={(event) => confirm('discard', event)}>버리기</Button>
				</div>
				<p class="mt-2 text-2xs text-muted-foreground" role="status">
					{applying ? '변경을 처리하고 있습니다.' : '받아들이면 검사 후 커밋합니다. 버리면 확인한 변경을 마지막 커밋으로 되돌립니다.'}
				</p>
			</section>
		{/if}
	</section>
{/if}

<Dialog.Root bind:open={dialogOpen}>
	{#if confirmation}
		{@const discard = confirmation.action === 'discard'}
		<Dialog.Content
			showCloseButton={false}
			class="gap-3 sm:max-w-md"
			onOpenAutoFocus={(event) => { event.preventDefault(); cancel?.focus(); }}
			onCloseAutoFocus={restoreConfirmationFocus}
		>
			<Dialog.Header>
				<Dialog.Title>변경 {discard ? '버리기' : '받아들이기'}</Dialog.Title>
				<Dialog.Description>
					{discard
						? '아래 파일의 변경을 버리고 마지막 커밋의 값으로 되돌립니다. 버린 변경은 복구할 수 없습니다.'
						: '아래 변경을 검증한 뒤 라이브에 커밋합니다. 검사에 실패하면 파일을 보존하고 쓰기를 중지한 상태를 유지합니다.'}
				</Dialog.Description>
			</Dialog.Header>
			<ul use:scrollFocus aria-label="확인할 변경 파일" class="max-h-40 space-y-1 overflow-y-auto rounded-md border p-3 wrap-anywhere focus-visible:outline-ring">
				{#each confirmation.review.changes as { path } (path)}
					<li><bdi class="font-mono">{path}</bdi></li>
				{/each}
			</ul>
			<Dialog.Footer>
				<Button bind:ref={cancel} variant="outline" class="h-9" onclick={() => (dialogOpen = false)}>취소</Button>
				<Button variant={discard ? 'destructive' : 'default'} class="h-9" onclick={submit}>변경 {discard ? '버리기' : '받아들이기'}</Button>
			</Dialog.Footer>
		</Dialog.Content>
	{/if}
</Dialog.Root>
