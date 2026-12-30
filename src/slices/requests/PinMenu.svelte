<script lang="ts">
	import * as Menu from '$hub-ui/ui/dropdown-menu/index.ts';
	import { statusNames } from './list.client.ts';
	import { pinIssue, stopOf, type PinView } from './pin.client.ts';
	import type { PinDraft } from './pin-draft.svelte.ts';
	import type { RequestRow } from './request.client.ts';

	let { view, draft, rows, stageAllowed, compact, picture, show }: {
		view: PinView;
		draft: PinDraft;
		rows: readonly RequestRow[];
		stageAllowed: boolean;
		compact: boolean;
		picture: boolean;
		show(id: string | null): void;
	} = $props();

	const touch = '[@media(hover:none)]:min-h-11';
	const segment = $derived(view.segment);
	const stop = $derived(stopOf(view));
</script>

<Menu.Content align="end" class="max-h-80 w-56" onCloseAutoFocus={(event) => {
	if (draft.active) event.preventDefault();
}}>
	{#if segment}
		{const current = $derived(segment)}
		{#if compact}
			<Menu.Item class={touch} data-pin-entry disabled={!stageAllowed || !picture || draft.active} onSelect={draft.beginArea}>영역 선택</Menu.Item>
		{/if}
		{#if stop?.beat !== undefined}
			{const beat = $derived(stop.beat)}
			<Menu.Item class={touch} disabled={!stageAllowed} onSelect={() => draft.begin({ segment: current.id, beat })}>이 장면 요청</Menu.Item>
		{/if}
		<Menu.Item class={touch} disabled={!stageAllowed} onSelect={() => draft.begin({ segment: current.id })}>슬라이드 요청</Menu.Item>
		<Menu.Item class={touch} disabled={!stageAllowed || !!pinIssue(view, { scene: current.scene })}
			onSelect={() => draft.begin({ scene: current.scene })}>컴포넌트 요청</Menu.Item>
	{/if}
	{#if rows.length}
		<Menu.Separator />
		<Menu.Label>이 덱의 요청 {rows.length}개</Menu.Label>
		{#each rows as item (item.file)}
			<Menu.Item class={touch} disabled={!item.id} onSelect={() => show(item.id)}>
				{#if item.request}<span class="shrink-0 text-2xs text-muted-foreground">{statusNames[item.request.status]}{item.place?.number ? ' · ' + item.place.number + '번' : ''}</span>{/if}
				<span class="truncate">{item.request?.text ?? item.file}</span>
			</Menu.Item>
		{/each}
	{/if}
</Menu.Content>
