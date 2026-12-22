<script lang="ts">
	import * as Field from '$hub-ui/ui/field/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import type { EditorPart } from './editor.client.ts';
	import { numericInput, type Change } from './inspector.client.ts';
	import type { FieldJson } from './ports.ts';

	let { part, label, value, change, multiline = false, number, name }: {
		part: EditorPart; label: string; value: string | number; change: Change; multiline?: boolean;
		number?: Extract<FieldJson, { kind: 'number' }>; name?: string;
	} = $props();
	const id = $props.id();
	let draft = $state<string | null>(null);
	let revision = $state(-1);
	let issue = $state('');
	let composing = false;
	let previewing = false;
	const active = $derived(part.view.writable && revision === part.view.revision);
	const shown = $derived(active && draft !== null ? draft : String(value));

	function reset() {
		if (previewing && active) part.actions.cancel();
		previewing = false;
		draft = null;
		issue = '';
		composing = false;
	}
	$effect(() => {
		if (!active && draft !== null) reset();
	});

	function edit(raw: string, final = false) {
		if (!part.view.writable || composing) return;
		if (draft === null) revision = part.view.revision;
		draft = raw;
		const next = number ? numericInput(raw, number) : raw;
		if (next === null || (number && typeof next === 'string')) {
			if (previewing) part.actions.cancel();
			previewing = false;
			issue = next === null ? (final ? '수를 끝까지 입력하세요.' : '') : String(next);
		} else if (next === value) {
			if (previewing) part.actions.cancel();
			previewing = false;
			issue = '';
			if (final || raw === String(value)) draft = null;
		} else {
			issue = change(next, !final);
			if (issue && previewing) part.actions.cancel();
			previewing = !issue && !final;
			if (final && !issue) draft = null;
		}
	}

	function finish() {
		if (draft !== null && active && !composing) edit(draft, true);
	}
	function input(event: Event) {
		const node = event.currentTarget;
		if (!(node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement)) return;
		if (composing || (event instanceof InputEvent && event.isComposing)) {
			revision = part.view.revision;
			draft = node.value;
		} else edit(node.value);
	}
	function key(event: KeyboardEvent) {
		if (event.isComposing || composing || event.keyCode === 229) return;
		if (event.key === 'Escape' && draft !== null) {
			event.preventDefault();
			event.stopPropagation();
			reset();
		} else if (event.key === 'Enter' && (!multiline || event.metaKey || event.ctrlKey)) {
			event.preventDefault();
			finish();
		} else if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
			finish();
		} else if (number && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
			event.preventDefault();
			const step = number.step ?? 1;
			const next = (Number(shown) || 0) + (event.key === 'ArrowUp' ? step : -step);
			edit(String(Number(next.toPrecision(15))));
		}
	}
	const handlers = {
		oninput: input, onblur: finish, onkeydown: key,
		oncompositionstart() { composing = true; },
		oncompositionend(event: CompositionEvent) {
			if (!composing) return;
			composing = false;
			input(event);
			if (event.currentTarget !== document.activeElement) finish();
		}
	};
</script>

<Field.Field class="min-w-0 gap-1" data-invalid={issue ? true : undefined}>
	<Field.Label for={id}>{label}</Field.Label>
	{#if multiline}
		<Textarea {id} data-field={name} rows={2} class="min-h-16 resize-y" value={shown} readonly={!part.view.writable}
			aria-invalid={!!issue} aria-describedby={issue ? id + '-error' : undefined} {...handlers} />
	{:else}
		<Input {id} data-field={name} data-number={number ? name : undefined} class="h-8" value={shown} readonly={!part.view.writable}
			inputmode={number ? 'decimal' : undefined} aria-invalid={!!issue} aria-describedby={issue ? id + '-error' : undefined} {...handlers} />
	{/if}
	{#if issue}
		<Field.Error id={id + '-error'}>{issue}</Field.Error>
	{/if}
</Field.Field>
