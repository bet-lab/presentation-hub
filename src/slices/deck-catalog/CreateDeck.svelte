<!-- 목록 한 곳에서 열고, 다른 작업 공간으로 떠나거나 닫으면 진행 중인 응답을 버린다. -->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { onDestroy, tick } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { Label } from '$hub-ui/ui/label/index.ts';
	import { sourceTag, submitDeck } from './create-deck.client.ts';
	import type { FinalRow } from './final.wire.ts';
	import type { DeckCreation } from './ports.ts';

	let { ports, writable, retry }: { ports: DeckCreation; writable: boolean; retry(): void } = $props();
	let open = $state(false);
	let id = $state('');
	let title = $state('');
	let from = $state<string | null>(null);
	/** 이 최종본의 모습으로 시작한다 */
	let final = $state.raw<FinalRow | null>(null);
	let etag = $state<string | null>(null);
	let error = $state<string | null>(null);
	let submitting = $state(false);
	let composing = false;
	let opener: HTMLElement;
	let request: AbortController;
	const ready = $derived(writable && !submitting && (from === null || etag !== null));

	/** 복제 창을 연 시점의 원본 태그를 고정한다. 최종본은 바뀌지 않아 태그를 확인하지 않는다. */
	export function show(wanted: string | { final: FinalRow } | null, trigger: HTMLElement) {
		if (!writable || open) return;
		request?.abort();
		request = new AbortController();
		const { signal } = request;
		opener = trigger;
		const source = typeof wanted === 'string' ? wanted : null;
		from = source;
		final = typeof wanted === 'string' ? null : wanted?.final ?? null;
		id = source ? source + '-copy' : final ? final.deck.id + '-copy' : '';
		title = final?.name ?? '';
		etag = error = null;
		submitting = composing = false;
		open = true;
		if (!source) return;
		const url = ports.workspace === undefined ? resolve('/api/decks/[id]', { id: source })
			: resolve('/api/w/[name]/decks/[id]', { name: ports.workspace, id: source });
		void sourceTag(url, signal).then((tag) => {
			if (signal.aborted) return;
			etag = tag;
			if (!tag) error = '원본을 확인하지 못했습니다. 복제 창을 다시 열어 주세요.';
		});
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!ready || composing) return;
		const { signal } = request;
		submitting = true;
		error = null;
		const message = await submitDeck(ports, signal, id.trim(), title, from && etag ? { from, etag } : final && { final: final.id })
			.catch(() => '생성 결과를 확인하지 못했습니다. 덱 목록을 다시 읽어 주세요.');
		if (signal.aborted) return;
		submitting = false;
		error = message;
		if (message) retry();
		else open = false;
	}

	function close(value: boolean) {
		if (value || submitting) return;
		request.abort();
		open = false;
	}

	onDestroy(() => request?.abort());
</script>

<Dialog.Root {open} onOpenChange={close}>
	<Dialog.Content showCloseButton={false} class="max-h-[90dvh] overflow-y-auto sm:max-w-sm"
		onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(() => opener?.focus()); }}>
		<Dialog.Header>
			<Dialog.Title>{from ? '덱 복제' : final ? '최종본으로 새 덱 만들기' : '새 덱'}</Dialog.Title>
			<Dialog.Description class="break-all">
				{from ? from + '의 내용과 첨부 파일을 함께 복제합니다.' : final ? `「${final.name}」의 슬라이드로 시작합니다. 기본 장면과 테마는 지금 것으로 그립니다.` : '기본 테마의 빈 덱을 만듭니다.'}
			</Dialog.Description>
		</Dialog.Header>
		<form class="grid gap-4" onsubmit={submit} oncompositionstart={() => composing = true} oncompositionend={() => composing = false}>
			{#if from === null}
				<div class="grid gap-1.5">
					<Label for="deck-title">제목</Label>
					<Input id="deck-title" bind:value={title} disabled={submitting} required />
				</div>
			{/if}
			<div class="grid gap-1.5">
				<Label for="deck-id">덱 id</Label>
				<Input id="deck-id" aria-describedby="deck-id-rule" class="font-mono" autocapitalize="none" spellcheck={false}
					bind:value={id} disabled={submitting} required />
				<p class="text-2xs text-muted-foreground" id="deck-id-rule">영문 소문자와 숫자를 쓰고 단어는 하이픈으로 잇습니다.</p>
			</div>
			{#if error}
				<p role="alert" class="break-words text-destructive">{error}</p>
			{:else if !writable}
				<p role="alert">쓰기 권한이 없습니다.</p>
			{:else if from && !etag}
				<p role="status">원본 확인 중</p>
			{/if}
			<Dialog.Footer>
				<Button variant="outline" onclick={() => close(false)} disabled={submitting}>취소</Button>
				<Button type="submit" class="transition-none" disabled={!ready}>{submitting ? '저장 중' : from ? '복제' : '만들기'}</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
