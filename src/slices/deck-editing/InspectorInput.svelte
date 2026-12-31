<script lang="ts">
	import { onDestroy, tick, untrack } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Field from '$hub-ui/ui/field/index.ts';
	import * as InputGroup from '$hub-ui/ui/input-group/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import EmphasisTools from './EmphasisTools.svelte';
	import { draftHistory } from './emphasis.client.ts';
	import { textStep, type TextStep } from './emphasis.values.ts';
	import { readPaste, type CopiedCells } from './paste-table.client.ts';
	import type { PasteSelection } from './paste.client.ts';
	import { pastedNumber } from './paste.values.ts';
	import type { EditorPart, PasteEdit } from './editor.client.ts';
	import { numericInput, shownNumber, type Change } from './inspector.client.ts';
	import type { DraftCell } from './kept-drafts.client.ts';
	import type { FieldJson } from './ports.ts';
	import { lookOwner } from './take-view.client.ts';
	import { usedId } from './takes.client.ts';

	let { part, label, value, change, paste, combine, grid = false, landing, placeholder, multiline = false, breaks = false, emphasis = false, number, name, at, description, hideLabel = false, shared = false }: {
		part: EditorPart; label: string; value: string | number; change: Change; multiline?: boolean; description?: string | null;
		paste?: (cells: CopiedCells, selection: PasteSelection) => string; combine?: () => string;
		grid?: boolean; landing?: { op?: PasteEdit; takeCaret: () => number | undefined };
		/** 한 줄 칸처럼 Enter로 확정하되 Shift+Enter로 줄을 나눈다. 여러 줄 칸이면 보지 않는다. */
		breaks?: boolean; emphasis?: boolean; placeholder?: string; hideLabel?: boolean;
		number?: Extract<FieldJson, { kind: 'number' }>; name?: string;
		/** 이 칸이 고치는 자리. 구간의 내용이면 JSON 포인터다. 무대의 글을 고치러 오거나 쓰던 글을 이어서 쓸 때 이 자리로 찾는다. */
		at?: string;
		/** 덱 전체의 값이라 구간을 바꿔도 같은 칸이다. */
		shared?: boolean;
	} = $props();
	const id = $props.id();
	const { actions } = untrack(() => part);
	/** 구간이 사라지면 같은 부품이 다음 구간의 값을 받을 수 있다. 처음 맡은 구간과 버전이 아니면 쓰지 않는다. */
	const owner = untrack(() => lookOwner(part.view.segment));
	let field = $state<HTMLInputElement | HTMLTextAreaElement | null>(null);
	let draft = $state<string | null>(null);
	let origin = $state('');
	let issue = $state('');
	let composing = $state(false);
	let steps = $state.raw<TextStep[]>([]);
	let beforeComposition = '';
	let continuing = false;
	// 커서가 다른 곳에 다녀오면 같은 위치에서 새로 쓰더라도 앞의 교체에 잇지 않는다.
	function movedCaret() {
		const last = steps.at(-1);
		if (composing || !last || !field) return;
		if (field.selectionStart !== field.selectionEnd || field.selectionStart !== last.start + last.insert.length) continuing = false;
	}
	// 이 창에서 강조하지 않은 글도 다른 창이 쓰는 동안 강조할 수 있다.
	const tracking = $derived(emphasis && !!at);
	let history = draftHistory();
	let selection: { start: number; end: number } | undefined;
	function remember() {
		if (tracking && field && !composing) selection = { start: field.selectionStart ?? 0, end: field.selectionEnd ?? 0 };
	}
	let gone = false;
	let previewing = false;
	/** draft와 같다. 부품을 걷을 때 $state는 같은 차례에 바꾸기 전의 값을 주므로, 방금 저장한 글을 남은 글로 여기지 않게 따로 쥔다. */
	let left: string | null = null;
	const text = $derived(number && typeof value === 'number' ? shownNumber(value, number) : String(value));
	const shown = $derived(draft ?? text);
	const drafting = $derived(draft !== null);
	const writable = $derived(part.view.writable);
	/** 입력 칸 끝에 보이기만 한다. 수를 읽을 때는 쓰지 않는다. */
	const unit = $derived(number?.unit);
	/** 쓰는 동안 다른 곳에서 이 칸을 바꿨다. 어느 쪽을 남길지는 사람이 고른다. */
	const moved = $derived(draft !== null && text !== origin && text !== draft);
	const mine = () => !gone && (shared || lookOwner(part.view.segment) === owner);
	const place = untrack(() => shared ? null : part.view.segment);
	/** 쓰던 글을 적어 둘 때의 자리. 수는 적어 두지 않는다. */
	const cell = $derived<DraftCell | null>(at === undefined || number ? null :
		{ segment: place?.id ?? null, ...(place && { take: usedId(place) }), at, label });
	let kept: DraftCell | null = null;

	function hold(next: string | null, keepHistory = false) {
		draft = left = next;
		if (next === null) {
			if (!keepHistory) history = draftHistory();
			steps = [];
			continuing = false;
		}
	}
	function reset() {
		if (previewing) actions.cancel();
		previewing = false;
		hold(null);
		issue = '';
		composing = false;
	}

	$effect(() => {
		if (drafting) return untrack(() => actions.draft());
	});
	// 잠긴 동안 칸을 떠났으면 풀린 뒤 이어서 확정한다. 아직 쓰는 중이면 기다린다.
	$effect(() => {
		if (drafting && writable && !moved) untrack(() => { if (field !== document.activeElement) finish(); });
	});
	$effect(() => {
		const next = draft === null ? null : cell;
		const text = { text: draft ?? '', origin };
		untrack(() => {
			// 목록에서 항목이 옮겨지면 같은 칸의 자리가 바뀐다.
			if (kept && kept.at !== next?.at) actions.keep?.(kept, null);
			if (next) actions.keep?.(next, text);
			kept = next;
		});
	});
	// 닫힌 탭에 남았던 글을 받는다. 그사이 칸이 바뀌었으면 출발한 값이 달라 어느 쪽을 쓸지 묻는다.
	const resuming = $derived(part.resuming && cell && part.resuming.at === cell.at && part.resuming.segment === cell.segment ? part.resuming : null);
	$effect(() => {
		const given = resuming;
		if (!given || !writable || !field) return;
		// 상위 패널과 목록이 먼저 펼쳐져야 복구한 글의 칸으로 초점을 옮길 수 있다.
		void tick().then(() => {
			if (gone || !field || !writable || draft !== null || given !== resuming) return;
			field.focus({ preventScroll: true });
			if (field !== document.activeElement) return;
			field.scrollIntoView({ block: 'center' });
			hold(given.text);
			origin = given.origin;
			given.taken();
		});
	});
	onDestroy(() => {
		gone = true;
		if (previewing) actions.cancel();
		if (left && !number) actions.lost(label, left, cell ?? undefined);
		else if (kept && left === null) actions.keep?.(kept, null);
	});

	function edit(raw: string, final = false) {
		if (composing || !mine()) return;
		if (draft === null || draft === text) origin = text;
		hold(raw);
		if (!writable || moved) return;
		const next = number ? numericInput(raw, number) : raw;
		if (next === null || (number && typeof next === 'string')) {
			if (previewing) actions.cancel();
			previewing = false;
			issue = next === null ? (final ? '수를 끝까지 입력하세요.' : '') : String(next);
		} else if (next === value || raw === text) {
			if (previewing) actions.cancel();
			previewing = false;
			issue = '';
			if (final || raw === text) hold(null, !final);
		} else {
			issue = change(next, !final, undefined, at && steps.length ? { at, steps } : undefined);
			if (issue && previewing) actions.cancel();
			previewing = !issue && !final;
			if (final && !issue) hold(null);
		}
	}

	function finish() {
		if (draft !== null && !composing) edit(draft, true);
		if (draft === null) history = draftHistory();
	}
	/**
	 * Chromium은 초점이 있던 칸을 걷기 직전에도 blur를 보낸다. 그때는 요소도 부품도 남아 있어 사람이 칸을 떠난 것과 구별되지 않는다.
	 * 걷는 일이 끝난 뒤에도 칸이 있을 때만 확정한다. 걷힌 칸의 글은 onDestroy가 남긴다.
	 */
	function leave() {
		queueMicrotask(() => {
			if (gone) return;
			if (draft === null) issue = '';
			finish();
		});
	}
	/** 여러 줄 칸은 Enter가 줄을 바꾸므로 Esc로 확정하고 떠난다. 긴 글을 버리지 않는다. 확정하지 못했으면 칸에 남는다. */
	function settle() {
		finish();
		if (!moved && !issue) field?.blur();
	}
	function keep() {
		origin = text;
		finish();
		field?.focus();
	}
	function discard() {
		reset();
		field?.focus();
	}
	$effect(() => {
		const to = landing;
		const node = field;
		if (!to || !node) return;
		void tick().then(() => {
			if (gone || to !== landing || node !== field || draft !== null) return;
			const caret = to.takeCaret();
			if (caret === undefined) return;
			node.focus();
			node.setSelectionRange(caret, caret);
		});
	});
	function pasted(event: ClipboardEvent) {
		if (!paste || !writable || composing || !mine() || event.defaultPrevented || !field || !event.clipboardData) return;
		if (multiline && !grid) return;
		const raw = event.clipboardData.getData('text/plain');
		const html = event.clipboardData.getData('text/html');
		if (!/<table[\s>]/i.test(html) && !/[\t\r\n]/.test(raw) && !(number && /[,−%]/.test(raw))) return;
		const data = readPaste(raw, html, !number && !grid ? 'paragraphs' : 'cells');
		if (multiline && typeof data !== 'string' && !data.table) return;
		event.preventDefault();
		if (typeof data === 'string') {
			issue = data;
			return;
		}
		if (!data.rows.length) return;
		if (data.rows.length === 1 && data.rows[0].length === 1) {
			const cell = data.rows[0][0];
			const insert = number ? String(pastedNumber(cell) ?? cell) : cell;
			// 브라우저의 선택 구간과 입력 이력에 남겨 한 칸 안에서 되돌릴 수 있게 한다.
			if (!document.execCommand('insertText', false, insert)) {
				field.setRangeText(insert, field.selectionStart ?? 0, field.selectionEnd ?? 0, 'end');
				edit(field.value);
			}
			return;
		}
		const before = field.value.slice(0, field.selectionStart ?? 0);
		const after = field.value.slice(field.selectionEnd ?? field.value.length);
		// 먼저 쓰던 글을 확정해 붙여넣기만 되돌려도 그 글은 남긴다.
		finish();
		if (draft === null) issue = paste(data, { before, after });
	}
	function input(event: Event, before = draft ?? text) {
		const node = event.currentTarget;
		if (!(node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement)) return;
		if (composing || (event instanceof InputEvent && event.isComposing)) {
			if (draft === null) origin = text;
			hold(node.value);
		} else {
			const restored = tracking && event instanceof InputEvent && history.restore(event.inputType, node.value);
			if (restored) {
				steps = restored;
				continuing = false;
			} else if (tracking && node.value !== before) {
				if (selection && selection.start === selection.end && node.value.length < before.length) {
					selection.start = Math.min(selection.start, node.selectionStart ?? selection.start);
				}
				const step = textStep(before, node.value, selection);
				const last = steps.at(-1);
				const typing = event instanceof CompositionEvent || (event instanceof InputEvent && event.inputType === 'insertText');
				// 고른 글을 지운 뒤 이어 쓰는 여러 키와 한글 음절은 처음 고른 범위를 한 번 바꾼 것이다.
				if (typing && continuing && last && step.start === step.end && step.start === last.start + last.insert.length) {
					steps = [...steps.slice(0, -1), { ...last, insert: last.insert + step.insert }];
				} else {
					steps = [...steps, step];
				}
				history.add(before, node.value, steps);
				continuing = typing || (event instanceof InputEvent && event.inputType.startsWith('delete'));
			}
			selection = undefined;
			edit(node.value);
		}
	}
	function key(event: KeyboardEvent) {
		if (event.isComposing || composing || event.keyCode === 229) return;
		if (event.key.startsWith('Arrow') || event.key === 'Home' || event.key === 'End') continuing = false;
		if (landing?.op && draft === null && (event.ctrlKey || event.metaKey) && event.code === 'KeyZ' && !event.shiftKey && !event.altKey) {
			event.preventDefault();
			if (actions.takeBack(landing.op)) field?.blur();
		} else if (event.key === 'Escape' && (multiline || draft !== null)) {
			event.preventDefault();
			event.stopPropagation();
			if (multiline) settle();
			else reset();
		} else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey || (!multiline && !(breaks && event.shiftKey)))) {
			event.preventDefault();
			finish();
		} else if ((event.metaKey || event.ctrlKey) && event.code === 'KeyS') {
			finish();
		} else if (number && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
			event.preventDefault();
			const step = number.step ?? 1;
			const next = (Number(shown) || 0) + (event.key === 'ArrowUp' ? step : -step);
			edit(String(Number(next.toPrecision(15))));
		}
	}
	const described = $derived(
		[description && '-description', unit && '-unit', issue && '-error', moved ? '-moved' : drafting && !writable && '-held']
			.filter(Boolean).map((end) => id + end).join(' ') || undefined
	);
	const handlers = {
		oninput: input, onpaste: pasted, onblur: leave, onkeydown: key,
		onbeforeinput: remember, onselectionchange: movedCaret,
		oncompositionstart() { beforeComposition = draft ?? text; remember(); composing = true; },
		oncompositionend(event: CompositionEvent) {
			if (!composing) return;
			composing = false;
			input(event, beforeComposition);
			if (event.currentTarget !== document.activeElement) leave();
		}
	};
</script>

<Field.Field class="min-w-0 gap-1" data-invalid={issue ? true : undefined}>
	<Field.Label class={hideLabel ? 'sr-only max-w-[1px]' : undefined} for={id}>{label}</Field.Label>
	{#if description}<Field.Description id={id + '-description'}>{description}</Field.Description>{/if}
	{#if multiline}
		<Textarea {id} bind:ref={field} data-field={name} data-at={at} rows={2} class="min-h-16 resize-y" value={shown} readonly={!writable}
			aria-invalid={!!issue} aria-describedby={described} {...handlers} />
	{:else if breaks}
		<Textarea {id} bind:ref={field} data-field={name} data-at={at} rows={1} {placeholder}
			class="max-h-40 min-h-8 min-w-0 border-border border-b-input px-2.5 py-1.5 leading-5 wrap-anywhere hover:border-input focus-visible:border-selected focus-visible:ring-selected/15 md:text-xs/5" value={shown} readonly={!writable}
			title="Shift+Enter로 줄을 나눕니다" aria-invalid={!!issue} aria-describedby={described} {...handlers} />
	{:else if unit}
		<InputGroup.Root class="h-8">
			<InputGroup.Input {id} bind:ref={field} data-field={name} data-at={at} data-number={name} class="h-full min-w-0" value={shown}
				readonly={!writable} inputmode="decimal" aria-invalid={!!issue} aria-describedby={described} {...handlers} />
			<InputGroup.Addon align="inline-end"><InputGroup.Text id={id + '-unit'}>{unit}</InputGroup.Text></InputGroup.Addon>
		</InputGroup.Root>
	{:else}
		<Input {id} bind:ref={field} data-field={name} data-at={at} data-number={number ? name : undefined} class="h-8" value={shown}
			readonly={!writable} inputmode={number ? 'decimal' : undefined} aria-invalid={!!issue} aria-describedby={described} {...handlers} />
	{/if}
	{#if emphasis && writable && field && at && !composing && !moved && !issue}
		<EmphasisTools {part} {at} {field} {text} {shown} {steps} {finish} />
	{/if}
	{#if combine && !drafting && writable}
		<div class="flex pt-1">
			<Button size="sm" variant="outline" class="max-sm:h-11 [@media(hover:none)]:h-11"
				onclick={() => { if (combine) issue = combine(); }}>한 칸에 모두 넣기</Button>
		</div>
	{/if}
	{#if moved}
		<div id={id + '-moved'} role="alert" class="grid gap-1 text-warning" data-draft-moved>
			<p>쓰는 동안 이 칸이 다른 곳에서 바뀌었습니다.</p>
			<p class="line-clamp-3 break-words text-muted-foreground">바뀐 값: {text || '비어 있음'}</p>
			<div class="flex flex-wrap gap-1">
				<Button size="sm" variant="outline" disabled={!writable} onclick={keep}>내 글 사용</Button>
				<Button size="sm" variant="outline" onclick={discard}>바뀐 값 사용</Button>
			</div>
		</div>
	{:else if drafting && !writable}
		<p id={id + '-held'} class="text-warning">쓰던 글을 남겨 두었습니다. 다시 쓸 수 있게 되면 이어서 저장합니다.</p>
	{/if}
	{#if issue}
		<Field.Error id={id + '-error'}>{issue}</Field.Error>
	{/if}
</Field.Field>
