<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Field from '$hub-ui/ui/field/index.ts';
	import InspectorChoice from './InspectorChoice.svelte';
	import InspectorMedia from './InspectorMedia.svelte';
	import { fieldName, initialValue, itemName, mediaKind, type Change, type InspectorContext } from './inspector.client.ts';
	import type { JsonValue } from './format.wire.ts';
	import type { FieldJson } from './ports.ts';

	let { context, field, items, examples, change, children, name }: {
		context: InspectorContext; field: FieldJson; items: JsonValue[]; examples: JsonValue[];
		change: Change; children: Snippet<[number]>; name: string;
	} = $props();
	const { view, actions } = $derived(context);
	const label = $derived(fieldName(field));
	let selected = $state(0);
	const index = $derived(Math.min(selected, items.length - 1));
	let drag = $state<{ to: number; revision: number } | null>(null);
	let adding = $state(false);
	let issue = $state('');
	const options = $derived(items.map((item, i) => ({ value: String(i), label: (i + 1) + '. ' + itemName(item, field) })));
	const moving = $derived(drag !== null && drag.revision === view.revision && view.writable);
	function choose(at: number) {
		selected = Math.max(0, at);
		issue = '';
		adding = false;
		return '';
	}
	function write(next: JsonValue[], at: number) {
		issue = change(next);
		if (!issue) choose(at);
		return issue;
	}
	function append(value: JsonValue) {
		return write([...items, value], items.length);
	}
	function move(to: number, preview = false) {
		if (!view.writable || to < 0 || to >= items.length) return;
		if (to === index) { if (preview) actions.cancel(); return; }
		const next = [...items];
		next.splice(index, 1);
		next.splice(to, 0, items[index]);
		if (preview) issue = change(next, true);
		else write(next, to);
	}
	function cancel() {
		if (moving) actions.cancel();
		drag = null;
	}
	function arrows(event: KeyboardEvent) {
		if (!view.writable || event.isComposing) return;
		if (moving && event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			cancel();
		} else if ((moving || event.altKey) && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
			event.preventDefault();
			event.stopPropagation();
			const to = (moving && drag ? drag.to : index) + (event.key === 'ArrowUp' ? -1 : 1);
			if (to < 0 || to >= items.length) return;
			if (moving && drag) drag.to = to;
			move(to, moving);
		}
	}
	function grab() {
		if (drag && moving) {
			const { to } = drag;
			drag = null;
			if (to !== index) move(to);
			else actions.cancel();
		} else drag = { to: index, revision: view.revision };
	}
</script>

<div class="grid min-w-0 gap-2" data-field-group="list">
	{#if items.length}
		<InspectorChoice label={label + ' 순서'} value={String(index)} {options} name="list" onkeydown={arrows} choose={(v) => choose(Number(v))} />
	{:else}
		<p class="font-medium">{label} 목록이 비어 있습니다.</p>
	{/if}
	<div class="flex flex-wrap gap-1">
		<Button size="sm" variant="outline" disabled={!view.writable || index <= 0} onclick={() => move(index - 1)}>위로</Button>
		<Button size="sm" variant="outline" disabled={!view.writable || index >= items.length - 1} onclick={() => move(index + 1)}>아래로</Button>
		<Button size="sm" variant="outline" disabled={!view.writable || items.length < 2}
			aria-pressed={moving} onkeydown={arrows} onblur={cancel} onclick={grab}>{moving ? '놓기' : '순서 이동'}</Button>
		<Button size="sm" variant="outline" disabled={!view.writable}
			onclick={() => field.kind === 'media' ? adding = !adding : append(initialValue(field, examples))}>{adding ? '취소' : '추가'}</Button>
		<Button size="sm" variant="ghost" disabled={!view.writable || index < 0}
			onclick={() => write(items.filter((_, i) => index !== i), index)}>삭제</Button>
	</div>
	{#if moving && drag}
		<span role="status">위아래 방향키로 옮기고 Space로 놓으세요. {drag.to + 1}번째 자리</span>
	{/if}
	{#if issue}<Field.Error>{issue}</Field.Error>{/if}
	{#if adding && field.kind === 'media'}
		<InspectorMedia {context} label={label + ' 추가'} kind={mediaKind(label, name)} value="" change={append} />
	{/if}
	{#if index >= 0}
		{#key index}
			{@render children(index)}
		{/key}
	{/if}
</div>
