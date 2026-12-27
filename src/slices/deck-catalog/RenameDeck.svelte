<!--
	덱의 파일 이름(id)을 바꾸는 창. 제목은 그대로 두고, 받는 파일과 동기화되는 폴더와 주소가 함께 바뀐다. 허브가 내용을 검사하고 저장하는
	동안에는 닫지 않는다.
-->
<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { Label } from '$hub-ui/ui/label/index.ts';
	import type { CheckDeckId, DeckRenaming } from './ports.ts';

	type Target = { id: string; name: string; etag: string };
	let { ports, deckIdIssue, taken, renamed }: {
		ports: DeckRenaming;
		deckIdIssue: CheckDeckId;
		/** 화면이 가진 목록에 그 이름이 있는지다. 다른 탭이 방금 만든 덱은 서버가 가린다 */
		taken(id: string): boolean;
		/** 새 목록을 그린 뒤 창을 닫을 때 초점을 돌릴 곳을 받는다. */
		renamed(to: string): Promise<HTMLElement | undefined>;
	} = $props();
	const uid = $props.id();
	let deck = $state.raw<Target | null>(null);
	let open = $state(false);
	let name = $state('');
	let error = $state<string | null>(null);
	let sending = $state(false);
	let composing = false;
	let field = $state<HTMLElement | null>(null);
	let opener: HTMLElement | undefined;
	let life = new AbortController();
	const to = $derived(name.trim());
	const valid = $derived(deckIdIssue(to) === null);
	const uses = $derived([['받는 파일', to + '.html'], ['동기화되는 폴더', 'decks/' + to], ['주소', '/decks/' + to + '/edit']]);

	export function show(target: Target, trigger: HTMLElement) {
		life.abort();
		life = new AbortController();
		deck = target;
		name = target.id;
		error = null;
		sending = composing = false;
		opener = trigger;
		open = true;
	}

	async function refuse(message: string) {
		error = message;
		await tick();
		field?.focus();
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (composing || !deck || sending || !to) return;
		if (to === deck.id) return close(false);
		if (!valid) return refuse('영문 소문자와 숫자로 쓰고, 단어는 하이픈으로 이어 주세요.');
		if (taken(to)) return refuse('같은 이름의 덱이 이미 있습니다. 다른 이름을 적어 주세요.');
		const { signal } = life;
		sending = true;
		error = null;
		const result = await ports.renameDeckFile({ id: deck.id, etag: deck.etag, to });
		if (signal.aborted) return;
		if (result.ok) {
			opener = await renamed(to);
			if (signal.aborted) return;
			open = sending = false;
		} else {
			sending = false;
			await refuse(result.message);
		}
	}

	function close(value: boolean) {
		if (value || sending) return;
		life.abort();
		open = false;
	}

	/** 앞의 이름을 골라 두어 바로 새로 적거나 끝만 고친다. */
	function begin(event: Event) {
		event.preventDefault();
		field?.focus();
		if (field instanceof HTMLInputElement) field.select();
	}

	onDestroy(() => life.abort());
</script>

<Dialog.Root {open} onOpenChange={close}>
	<Dialog.Content closable={false} class="max-h-[90dvh] overflow-y-auto sm:max-w-sm" onOpenAutoFocus={begin}
		onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(() => opener?.focus()); }}>
		<Dialog.Header>
			<Dialog.Title>파일 이름 바꾸기</Dialog.Title>
			<Dialog.Description class="wrap-anywhere">「{deck?.name}」의 제목은 바뀌지 않습니다.</Dialog.Description>
		</Dialog.Header>
		<form class="grid gap-4" onsubmit={submit} oncompositionstart={() => { composing = true; }} oncompositionend={() => { composing = false; }}>
			<div class="grid gap-1.5">
				<Label for={uid + '-name'}>파일 이름</Label>
				<Input id={uid + '-name'} bind:ref={field} class="font-mono" autocapitalize="none" autocomplete="off" spellcheck={false}
					aria-invalid={error !== null || undefined} aria-describedby={(error ? uid + '-error ' : '') + uid + '-rule'}
					bind:value={name} oninput={() => { error = null; }} disabled={sending} required />
				<p class="text-2xs text-balance text-muted-foreground" id={uid + '-rule'}>영문 소문자와 숫자를 쓰고 단어는 하이픈으로 잇습니다.</p>
			</div>
			<dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
				{#each uses as [label, value] (label)}
					<dt class="text-muted-foreground">{label}</dt>
					<dd class="font-mono wrap-anywhere">{valid ? value : '—'}</dd>
				{/each}
			</dl>
			{#if error}
				<p id={uid + '-error'} role="alert" class="wrap-break-word text-destructive">{error}</p>
			{:else}
				<p role="status" class="text-pretty text-muted-foreground">{sending ? '내용 전체를 검사하고 저장하는 중입니다.' : '예전 주소로 열어도 이 덱이 열립니다.'}</p>
			{/if}
			<Dialog.Footer>
				<Button variant="outline" onclick={() => close(false)} disabled={sending}>취소</Button>
				<Button type="submit" class="transition-none" disabled={sending || !to}>{sending ? '바꾸는 중' : '바꾸기'}</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
