<script lang="ts">
	import Bold from '@lucide/svelte/icons/bold';
	import Baseline from '@lucide/svelte/icons/baseline';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import * as Tooltip from '$hub-ui/ui/tooltip/index.ts';
	import { shortcut } from './editor-clipboard.client.ts';
	import { hasBold, formats, moveMarks, pressed, toggleMark, type Emphasis, type TextStep } from './emphasis.client.ts';
	import { propAt, stepsOf, submit } from './inspector.client.ts';
	import type { EditorPart } from './editor.client.ts';
	import { sameBoldWeight } from './theme-fonts.client.ts';
	import { lookOwner } from './take-view.client.ts';

	let { part, at, field, text, shown, steps, finish }: {
		part: EditorPart; at: string; text: string; shown: string; steps: TextStep[]; field: HTMLInputElement | HTMLTextAreaElement; finish(): void;
	} = $props();

	// 무대가 덱과 요소의 덧씌운 값을 모두 적용한 뒤 실제로 쓰는 가족과 굵기를 본다.
	// 시스템 글꼴과 아직 읽지 못한 글꼴은 지원 범위를 단정할 수 없다.
	function atHeaviest() {
		const frame = field.closest('[data-deck-editor]')?.querySelector<HTMLIFrameElement>('[data-editor-stage] iframe');
		const page = frame?.contentDocument;
		const element = page?.querySelector('.ph-stage:not([inert]) [data-object-from="' + CSS.escape(at) + '"]');
		if (!page?.defaultView || !element) return false;
		const style = page.defaultView.getComputedStyle(element);
		const family = style.fontFamily.split(',')[0].trim().replace(/["']/g, '');
		const faces = [...page.fonts].filter(face => face.family.replace(/["']/g, '') === family && face.style === style.fontStyle);
		if (!faces.some(face => face.status === 'loaded')) return false;
		return sameBoldWeight(Number(style.fontWeight), faces.map(face => face.weight));
	}

	const tools = [
		{ style: 'bold', name: '굵게', key: 'B', Icon: Bold },
		{ style: 'accent', name: '강조색', key: 'Shift+E', Icon: Baseline }
	] as const;
	let heaviest = $state(false);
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
		if (!field || bar?.contains(document.activeElement)) return;
		const start = field.selectionStart ?? 0, end = field.selectionEnd ?? 0;
		const selected = document.activeElement === field && field.value.slice(start, end).trim();
		range = selected ? { start, end } : null;
		if (selected) heaviest = atHeaviest();
	}

	function apply(style: Emphasis) {
		if (!range) return;
		const { start, end } = range;
		const clear = style === 'bold' && atHeaviest();
		if (clear && !hasBold(values, start, end)) return;
		const text = field.value;
		const owner = lookOwner(part.view.segment);
		finish();
		const { actions } = part, view = actions.current();
		const { segment } = view;
		const path = stepsOf(at);
		if (!view.writable || !segment || lookOwner(segment) !== owner || !path || propAt(segment.props, path) !== text) return;
		const marks = toggleMark(segment.marks ?? [], at, text, start, end, style, clear ? 'clear' : 'toggle');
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
				{const active = $derived(style === 'bold' && heaviest
					? hasBold(values, range.start, range.end) : pressed(values, range.start, range.end, style))}
				{const unavailable = $derived(style === 'bold' && heaviest && !active)}
				<Tooltip.Root>
					<Tooltip.Trigger>
						{#snippet child({ props })}
							<ToggleButton {...props} size="icon" class="[@media(hover:none)]:min-w-11 aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
								aria-label={name} aria-disabled={unavailable || undefined} pressed={active}
								onmousedown={(event) => event.preventDefault()} onclick={() => apply(style)}>
								<Icon aria-hidden="true" />
							</ToggleButton>
						{/snippet}
					</Tooltip.Trigger>
					<Tooltip.Content side="bottom" align="start" class="flex-col items-start gap-0.5">
						<span>{name} {shortcut(key)}</span>
						{#if unavailable}<span>이 글꼴에는 더 굵은 글자가 없습니다. 강조색을 쓰세요.</span>{/if}
					</Tooltip.Content>
				</Tooltip.Root>
			{/each}
		</Tooltip.Provider>
	</div>
{/if}
