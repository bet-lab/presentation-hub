<!-- 최종본의 이름만 바꾸는 창. 보관한 모습은 바꾸지 않는다. -->
<script lang="ts">
	import { onDestroy, tick } from 'svelte';
	import { resolve } from '$app/paths';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/ui/dialog/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { Label } from '$hub-ui/ui/label/index.ts';
	import { renameFinal } from './final-requests.client.ts';
	import type { FinalRow } from './final.wire.ts';

	/** 바꾼 뒤의 최종본을 알린다 */
	let { renamed }: { renamed(final: FinalRow): void } = $props();
	const uid = $props.id();
	let final = $state.raw<FinalRow | null>(null);
	let open = $state(false);
	let name = $state('');
	let error = $state<string | null>(null);
	let sending = $state(false);
	let composing = false;
	let opener: HTMLElement | undefined;
	let life = new AbortController();

	export function show(next: FinalRow, trigger: HTMLElement) {
		life.abort();
		life = new AbortController();
		final = next;
		name = next.name;
		error = null;
		sending = composing = false;
		opener = trigger;
		open = true;
	}

	async function submit(event: SubmitEvent) {
		event.preventDefault();
		if (composing || !final || sending || !name.trim()) return;
		if (name.trim() === final.name) return close(false);
		const { signal } = life;
		sending = true;
		error = null;
		const result = await renameFinal({ url: resolve('/api/finals/[id]', { id: final.id }), etag: final.etag, name: name.trim(), signal });
		if (signal.aborted) return;
		sending = false;
		if (result.ok) {
			renamed(result.value);
			open = false;
		} else error = result.message;
	}

	function close(value: boolean) {
		if (value || sending) return;
		life.abort();
		open = false;
	}

	onDestroy(() => life.abort());
</script>

<Dialog.Root {open} onOpenChange={close}>
	<Dialog.Content showCloseButton={false} onCloseAutoFocus={(event) => { event.preventDefault(); void tick().then(() => opener?.focus()); }}>
		<Dialog.Header><Dialog.Title>이름 바꾸기</Dialog.Title></Dialog.Header>
		<form class="grid gap-4" onsubmit={submit} oncompositionstart={() => { composing = true; }} oncompositionend={() => { composing = false; }}>
			<div class="grid gap-1.5">
				<Label for={uid + '-name'}>이름</Label>
				<Input id={uid + '-name'} bind:value={name} disabled={sending} maxlength={60} autocomplete="off" required />
			</div>
			{#if error}<p role="alert" class="break-keep text-destructive">{error}</p>{/if}
			<Dialog.Footer>
				<Button variant="outline" onclick={() => close(false)} disabled={sending}>취소</Button>
				<Button type="submit" class="transition-none" disabled={sending || !name.trim()}>{sending ? '바꾸는 중' : '바꾸기'}</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
