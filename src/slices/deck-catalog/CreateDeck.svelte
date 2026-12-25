<!-- 목록 한 곳에서 열고, 다른 작업 공간으로 떠나거나 닫으면 진행 중인 응답을 버린다. -->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { onDestroy, tick } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { Label } from '$hub-ui/ui/label/index.ts';
	import { sourceTag, submitDeck, type DeckRefusal } from './create-deck.client.ts';
	import { copiedDeckId, newDeckId } from './deck-id.client.ts';
	import type { DeckCreation } from './ports.ts';

	let { ports, writable, taken, retry }: {
		ports: DeckCreation;
		writable: boolean;
		/** 화면이 가진 목록에 그 id가 있는지다. 다른 탭이 방금 만든 덱은 서버가 가린다 */
		taken(id: string): boolean;
		retry(): void;
	} = $props();
	let open = $state(false);
	let title = $state('');
	let from = $state<string | null>(null);
	/** 사람이 적은 id. 손대기 전에는 제목이나 원본에서 지은 이름을 채워 둔다 */
	let written = $state<string | null>(null);
	const id = $derived(written ?? (from ? copiedDeckId(from, taken) : newDeckId(title, new Date(), taken)));
	let etag = $state<string | null>(null);
	let error = $state<DeckRefusal | null>(null);
	const fields = $state<Record<'title' | 'id', HTMLElement | null>>({ title: null, id: null });
	let submitting = $state(false);
	let composing = false;
	let opener: HTMLElement;
	let request: AbortController;
	const ready = $derived(writable && !submitting && (from === null || etag !== null));

	/** 복제 창을 연 시점의 원본 태그를 고정한다. */
	export function show(source: string | null, trigger: HTMLElement) {
		if (!writable || open) return;
		request?.abort();
		request = new AbortController();
		const { signal } = request;
		opener = trigger;
		from = source;
		title = '';
		written = etag = error = null;
		submitting = composing = false;
		open = true;
		if (!source) return;
		void sourceTag(deckUrl(source), signal).then((tag) => {
			if (signal.aborted) return;
			etag = tag;
			if (!tag) error = { message: '원본을 확인하지 못했습니다. 복제 창을 다시 열어 주세요.' };
		});
	}

	const deckUrl = (deck: string) => ports.workspace === undefined ? resolve('/api/decks/[id]', { id: deck })
		: resolve('/api/w/[name]/decks/[id]', { name: ports.workspace, id: deck });

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (!ready || composing) return;
		const { signal } = request;
		submitting = true;
		error = null;
		const name = id.trim();
		// 저장하는 동안 목록에 이 덱이 실려도 칸에 채운 이름은 그대로 둔다
		written = name;
		const refusal = await submitDeck(ports, signal, name, title, from && etag ? { from, etag } : null, taken)
			.catch((): DeckRefusal => ({ message: '덱을 만들었는지 확인하지 못했습니다. 덱 목록을 다시 불러와 확인하세요.' }));
		// 목록을 받은 뒤 다른 탭이 만든 덱이면 서버가 거절한다. 그때도 고칠 칸은 id다.
		if (refusal && !refusal.field && !signal.aborted && await sourceTag(deckUrl(name), signal)) refusal.field = 'id';
		if (signal.aborted) return;
		submitting = false;
		error = refusal;
		if (!refusal) {
			open = false;
			return;
		}
		retry();
		await tick();
		if (refusal.field) fields[refusal.field]?.focus();
	}

	/** 거절된 칸을 고치기 시작하면 앞의 이유를 걷는다. */
	function mended(field: 'title' | 'id') {
		if (error?.field === field) error = null;
	}

	function close(value: boolean) {
		if (value || submitting) return;
		request.abort();
		open = false;
	}

	onDestroy(() => request?.abort());
</script>

<Dialog.Root {open} onOpenChange={close}>
	<Dialog.Content closable={false} class="max-h-[90dvh] overflow-y-auto sm:max-w-sm"
		onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(() => opener?.focus()); }}>
		<Dialog.Header>
			<Dialog.Title>{from ? '덱 복제' : '새 덱'}</Dialog.Title>
			<Dialog.Description class="break-all">
				{from ? from + '의 내용과 첨부 파일을 함께 복제합니다.' : '기본 테마의 빈 덱을 만듭니다.'}
			</Dialog.Description>
		</Dialog.Header>
		<form class="grid gap-4" onsubmit={submit} oncompositionstart={() => composing = true} oncompositionend={() => composing = false}>
			{#if from === null}
				<div class="grid gap-1.5">
					<Label for="deck-title">제목</Label>
					<Input id="deck-title" bind:ref={fields.title} aria-invalid={error?.field === 'title' || undefined}
						bind:value={title} oninput={() => mended('title')} disabled={submitting} required />
				</div>
			{/if}
			<div class="grid gap-1.5">
				<Label for="deck-id">덱 id</Label>
				<Input id="deck-id" bind:ref={fields.id} aria-invalid={error?.field === 'id' || undefined}
					aria-describedby={error?.field === 'id' ? 'deck-error deck-id-rule' : 'deck-id-rule'}
					class="font-mono" autocapitalize="none" spellcheck={false} bind:value={() => id, (value) => written = value} oninput={() => mended('id')}
					disabled={submitting} required />
				<p class="text-2xs text-balance text-muted-foreground" id="deck-id-rule">주소에 쓰는 이름입니다. 영문 소문자와 숫자를 쓰고 단어는 하이픈으로 잇습니다.</p>
			</div>
			{#if error}
				<p id="deck-error" role="alert" class="wrap-break-word text-destructive">{error.message}</p>
			{:else if !writable}
				<p role="alert">읽기 전용이라 덱을 만들 수 없습니다.</p>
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
