<script lang="ts">
	import { onDestroy } from 'svelte';
	import ImageDown from '@lucide/svelte/icons/image-down';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import type { EditorPart } from './editor.client.ts';
	import { presentPlace } from './present-link.client.ts';
	import { segmentRows } from './segment-list.client.ts';
	import { slidePng } from './slide-png.client.ts';

	let { view, actions, restore }: EditorPart & { restore(): void } = $props();
	let open = $state(false);
	let id = $state('');
	let choice = $state<'last' | 'here'>('last');
	let taking = $state.raw<AbortController>();
	let notice = $state('');
	let failure = $state('');
	const row = $derived(open && !view.peek && view.segment?.id === id ? segmentRows(view).rows.find((item) => item.id === id) : null);
	const last = $derived(row?.segment.beats.length ?? 0);
	const here = $derived(row && !row.segment.skip ? (presentPlace(view)?.scene ?? 1) - 1 : 0);
	const options = $derived([
		{ value: 'last', label: '마지막 모습', at: last },
		{ value: 'here', label: '지금 보는 장면', at: here }
	]);
	const option = 'flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-3 has-checked:border-selected has-checked:bg-selected/5';

	export function show() {
		id = actions.current().segment?.id ?? '';
		choice = 'last';
		notice = failure = '';
		open = true;
	}

	function close() {
		taking?.abort();
		taking = undefined;
		open = false;
	}
	onDestroy(close);

	async function receive() {
		if (taking || !row || row.segment.skip) return;
		const now = actions.current();
		if (now.deck !== view.deck || now.segment?.id !== id) return;
		const mine = taking = new AbortController();
		failure = '';
		const problem = await slidePng({ view: now, actions }, choice === 'here' ? here : last, mine.signal, (text) => {
			if (!mine.signal.aborted) notice = text;
		});
		if (mine.signal.aborted) return;
		taking = undefined;
		notice = '';
		if (problem) failure = problem;
		else close();
	}
</script>

<Dialog.Root {open} onOpenChange={close}>
	<Dialog.Content closable={false} class="max-h-[90dvh] overflow-y-auto sm:p-5" onCloseAutoFocus={(event) => { event.preventDefault(); restore(); }}>
		<Dialog.Header>
			<Dialog.Title class="flex items-center gap-2"><ImageDown aria-hidden="true" class="size-5 text-selected" />PNG로 저장</Dialog.Title>
			<Dialog.Description class="wrap-anywhere">{row ? `${row.index + 1}번 슬라이드 · ${row.title}` : '슬라이드가 바뀌었습니다. 다시 선택해 주세요.'}</Dialog.Description>
		</Dialog.Header>
		{#if row?.segment.skip}
			<p class="break-keep text-warning">발표에서 제외한 슬라이드입니다. 슬라이드 메뉴에서 <span class="whitespace-nowrap">「다시 포함」을</span> 선택한 뒤 받아 주세요.</p>
		{:else if row}
			{#if last}
				<fieldset class="grid min-w-0 gap-2" disabled={!!taking}>
					<legend class="sr-only">저장할 장면</legend>
					{#each options as { value, label, at } (value)}
						<label class={option}>
							<input class="size-4 accent-selected" type="radio" name="png-scene" bind:group={choice} {value} />
							<span class="font-medium">{label}</span>
							<span class="ml-auto text-muted-foreground tabular-nums">{at + 1} / {last + 1}</span>
						</label>
					{/each}
				</fieldset>
			{/if}
			<div class="grid gap-1">
				<p class="font-medium tabular-nums">{last ? '' : '장면 1개 · '}{view.deck.canvas.w * 2} × {view.deck.canvas.h * 2} 픽셀</p>
				<p class={view.savedTag ? 'text-muted-foreground' : 'text-warning'}>{view.savedTag ? '저장된 내용입니다.' : '저장하지 않은 변경도 포함됩니다.'}</p>
			</div>
			{#if failure}<p role="alert" class="wrap-anywhere break-keep text-destructive">{failure}</p>
			{:else if notice}<p role="status" class="break-keep text-muted-foreground">{notice}</p>{/if}
		{/if}
		<div class="flex justify-end gap-2 [@media(hover:none)]:[&_button]:min-w-11">
			<Button variant="outline" onclick={close}>{!row || row.segment.skip ? '닫기' : '취소'}</Button>
			{#if row && !row.segment.skip}
				<Button disabled={!!taking} onclick={() => void receive()}>{failure ? '다시 시도' : '받기'}</Button>
			{/if}
		</div>
	</Dialog.Content>
</Dialog.Root>
