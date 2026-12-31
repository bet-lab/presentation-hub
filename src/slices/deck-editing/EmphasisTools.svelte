<script lang="ts">
	import Bold from '@lucide/svelte/icons/bold';
	import Baseline from '@lucide/svelte/icons/baseline';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import * as Tooltip from '$hub-ui/ui/tooltip/index.ts';
	import { shortcut } from './editor-clipboard.client.ts';
	import { formats, moveMarks, pressed, toggleMark, type Emphasis, type TextStep } from './emphasis.client.ts';
	import { propAt, stepsOf, submit } from './inspector.client.ts';
	import type { EditorPart } from './editor.client.ts';
	import { lookOwner } from './take-view.client.ts';

	let { part, at, field, text, shown, steps, finish }: {
		part: EditorPart; at: string; text: string; shown: string; steps: TextStep[]; field: HTMLInputElement | HTMLTextAreaElement; finish(): void;
	} = $props();

	const tools = [
		{ style: 'bold', name: '굵게', key: 'B', Icon: Bold },
		{ style: 'accent', name: '강조색', key: 'Shift+E', Icon: Baseline }
	] as const;
	let bar = $state<HTMLElement>();
	let range = $state<{ start: number; end: number } | null>(null);
	const values = $derived.by(() => {
		const marks = part.view.segment?.marks ?? [];
		return formats(text === shown ? marks : moveMarks(marks, at, text, shown, steps), at, shown);
	});

	$effect(() => {
		bar?.scrollIntoView({ block: 'nearest' });
	});

	function read() {
		if (bar?.contains(document.activeElement)) return;
		const start = field.selectionStart ?? 0, end = field.selectionEnd ?? 0;
		range = document.activeElement === field && field.value.slice(start, end).trim() ? { start, end } : null;
	}

	function apply(style: Emphasis) {
		if (!range) return;
		const { start, end } = range;
		const text = field.value;
		const owner = lookOwner(part.view.segment);
		finish();
		const { actions } = part, view = actions.current();
		const { segment } = view;
		const path = stepsOf(at);
		if (!view.writable || !segment || lookOwner(segment) !== owner || !path || propAt(segment.props, path) !== text) return;
		const marks = toggleMark(segment.marks ?? [], at, text, start, end, style);
		const why = submit({ view, actions }, { kind: 'setMarks', id: segment.id, marks: marks.length ? marks : null });
		if (why) actions.notify(why);
		field.focus({ preventScroll: true });
		field.setSelectionRange(start, end);
	}

	$effect(() => {
		const node = field;
		const controller = new AbortController();
		const { signal } = controller;
		node.addEventListener('selectionchange', read, { signal });
		document.addEventListener('focusin', read, { signal });
		node.addEventListener('blur', () => queueMicrotask(read), { signal });
		node.addEventListener('keydown', (event) => {
			if (!(event instanceof KeyboardEvent) || event.isComposing || event.keyCode === 229 || event.altKey ||
				!(event.metaKey || event.ctrlKey)) return;
			const style = event.code === 'KeyB' && !event.shiftKey ? 'bold' : event.code === 'KeyE' && event.shiftKey ? 'accent' : null;
			if (!style) return;
			read();
			if (!range) return;
			event.preventDefault();
			if (!event.repeat) apply(style);
		}, { signal });
		read();
		return () => controller.abort();
	});
</script>

{#if range}
	<div class="flex gap-1" role="group" aria-label="선택한 글 강조" bind:this={bar}>
		<Tooltip.Provider delayDuration={200}>
			{#each tools as { style, name, key, Icon } (style)}
				{const active = $derived(pressed(values, range.start, range.end, style))}
				<Tooltip.Root>
					<Tooltip.Trigger>
						{#snippet child({ props })}
							<ToggleButton {...props} size="icon" class="[@media(hover:none)]:min-w-11" aria-label={name} pressed={active}
								onmousedown={(event) => event.preventDefault()} onclick={() => apply(style)}>
								<Icon aria-hidden="true" />
							</ToggleButton>
						{/snippet}
					</Tooltip.Trigger>
					<Tooltip.Content>{name} {shortcut(key)}</Tooltip.Content>
				</Tooltip.Root>
			{/each}
		</Tooltip.Provider>
	</div>
{/if}
