<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import * as Field from '$hub-ui/ui/field/index.ts';
	import InspectorChoice from './InspectorChoice.svelte';
	import InspectorInput from './InspectorInput.svelte';
	import InspectorList from './InspectorList.svelte';
	import InspectorMedia from './InspectorMedia.svelte';
	import InspectorToggle from './InspectorToggle.svelte';
	import { changeProp, initialValue, mediaKind, optionName, propAt, replace, sameSelection, type FieldPath, type InspectorContext } from './inspector.client.ts';
	import type { PasteEdit } from './editor.client.ts';
	import type { CopiedCells } from './paste-table.client.ts';
	import { planPaste, type CellField, type PasteSelection } from './paste.client.ts';
	import type { TextSteps } from './emphasis.values.ts';
	import type { ItemShift } from './edit.client.ts';
	import type { JsonObject, JsonValue } from './format.wire.ts';
	import { pointerOf } from './overlay.values.ts';
	import { CROP_NUMBERS, cropItem } from './picture-crop.client.ts';
	import type { FieldJson } from './ports.ts';
	import { isJsonObject } from './props.values.ts';

	let { context, fields, props, example }: {
		context: InspectorContext; fields: Record<string, FieldJson>; props: JsonObject; example?: JsonObject;
	} = $props();
	const disabled = $derived(!context.view.writable);
	const beats = $derived(context.view.segment?.beats ?? []);
	const update = (path: FieldPath) => (value: JsonValue, preview = false, shift?: ItemShift, edits?: TextSteps) => changeProp(context, path, value, preview, shift, edits);
	// 항목 수가 바뀌면 입력 부품이 다시 생긴다. 초점과 합치기 선택은 그 위에서 붙인 자리에만 남긴다.
	type Landing = { at: string; revision: number; op?: PasteEdit; takeCaret: () => number | undefined };
	let landing = $state.raw<Landing | null>(null);
	let choice = $state.raw<{ single: PasteEdit; caret: number } | null>(null);
	const placed = $derived(landing?.revision === context.view.revision ? landing : null);
	// 다른 행으로 갔다가 돌아와도 같은 붙여넣기가 초점을 다시 가져가지 않는다.
	function place(at: string, caret: number, op?: PasteEdit) {
		let pending = true;
		landing = { at, revision: context.actions.current().revision, op, takeCaret() {
			if (!pending) return;
			pending = false;
			return caret;
		} };
	}
	function paste(path: FieldPath, field: CellField, cells: CopiedCells, selection: PasteSelection) {
		choice = null;
		const { view, actions } = context;
		const { segment } = view;
		if (!segment || !actions.paste || !sameSelection(view, actions.current())) return '편집하던 칸이 바뀌었습니다.';
		const plan = planPaste(segment.props, path, field, cells, selection);
		if (typeof plan === 'string') return plan;
		const { props, list, message, caret, edits } = plan;
		const op: PasteEdit | undefined = props === segment.props ? undefined : { kind: 'setProps', id: segment.id, props, ...(list && { list }), ...(edits && { edits }) };
		const issue = op ? actions.paste(op) : '';
		if (issue) return issue;
		place(pointerOf(path), caret, op);
		if (field.kind === 'text') {
			const insert = cells.rows.map((row) => row.join(' ')).join('\n');
			const joined = selection.before + insert;
			const all = replace(segment.props, path, joined + selection.after);
			const original = propAt(segment.props, path);
			if (isJsonObject(all) && typeof original === 'string') {
				const steps = [{ start: selection.before.length, end: original.length - selection.after.length, insert }];
				choice = { single: { kind: 'setProps', id: segment.id, props: all, edits: { at: pointerOf(path), steps } }, caret: joined.length };
			}
		}
		actions.notify(message);
		return '';
	}
	function combine() {
		const last = placed;
		const one = choice;
		choice = null;
		const { actions } = context;
		if (!last || !one || !actions.paste || last.revision !== actions.current().revision) return '붙여넣은 뒤 내용이 바뀌었습니다.';
		const issue = actions.paste(one.single, last.op);
		if (!issue) {
			place(last.at, one.caret, one.single);
			actions.notify('한 칸에 모두 넣었습니다.');
		}
		return issue;
	}
	function textLabel(label: string, path: FieldPath) {
		const row = path.at(-1);
		return typeof row === 'number' ? label + ' ' + (row + 1) + '번째 항목' : label;
	}
	const groupNames = [
		{ id: 'list', title: '', kinds: ['list', 'variant'] },
		{ id: 'text', title: '글과 모양', kinds: ['text', 'color', 'select', 'boolean'] },
		{ id: 'media', title: '', kinds: ['media'] },
		{ id: 'number', title: '수치와 등장', kinds: ['number', 'beat'] }
	];
</script>

{#snippet group(declarations: Record<string, FieldJson>, object: JsonObject, path: FieldPath, samples: JsonObject[], branch?: string)}
	{@const crop = cropItem(declarations, object, path)}
	{@const box = context.view.segment?.scene === 'free-layout' && path.length === 2 && path[0] === 'boxes'}
	{#each groupNames as section (section.id)}
		{@const entries = Object.entries(declarations).filter(([key, field]) => section.kinds.includes(field.kind) && !(box && key === 'group') && !(crop && CROP_NUMBERS.includes(key)))}
		{#if entries.length}
			<div class={['grid min-w-0 gap-2', !path.length && 'group-block']} data-field-group={section.id}>
				{#if section.title}<h3 class="font-semibold">{section.title}</h3>{/if}
				<div class="fields">
					{#each entries as [key, field], position (key)}
						<div class="min-w-0" class:wide={field.description !== null || !['color','select','number','beat'].includes(field.kind)}>
							{@render single(field, key, object[key], [...path, key], samples.flatMap((sample) => Object.hasOwn(sample, key) ? [sample[key]] : []), branch, position === 0, crop)}
						</div>
					{/each}
				</div>
			</div>
		{/if}
	{/each}
{/snippet}

{#snippet single(field: FieldJson, name: string, value: JsonValue, path: FieldPath, examples: JsonValue[], branch?: string, first = true, crop: ComponentProps<typeof InspectorMedia>['crop'] = null)}
	{@const change = update(path)}
	{#if field.kind === 'list' && Array.isArray(value)}
		{@const samples = examples.flatMap((example) => Array.isArray(example) ? example : [])}
		<InspectorList {first} {context} {name} {path} description={field.description} field={field.item} items={value} examples={samples} {change}>
			{#snippet children(index)}
				{@render single(field.item, name, value[index], [...path, index], samples, branch)}
			{/snippet}
		</InspectorList>
	{:else if field.kind === 'variant' && isJsonObject(value)}
		{@const tag = String(value[field.tag])}
		{@const variants = Object.keys(field.cases)}
		{#if variants.length > 1}
			<InspectorChoice label={field.label + ' 종류'} description={field.description} {name} value={tag} {disabled}
				options={variants.map((value) => ({ value, label: optionName(value) }))}
				choose={(next) => change(initialValue(field, examples, next, value))} />
		{:else if field.description}
			<Field.Description>{field.description}</Field.Description>
		{/if}
		{#key tag}
			{@render group(field.cases[tag], value, path, examples.filter(isJsonObject).filter((item) => item[field.tag] === tag), tag)}
		{/key}
	{:else if field.kind === 'text' && typeof value === 'string'}
		{@const heading = path.length === 1 && name === 'title'}
		<InspectorInput part={context} paste={typeof path.at(-1) === 'number' ? (cells, selection) => paste(path, field, cells, selection) : undefined}
			landing={placed?.at === pointerOf(path) ? placed : undefined}
			grid={typeof path.at(-2) === 'number'} combine={choice && placed?.at === pointerOf(path) ? combine : undefined}
			label={textLabel(field.label, path)} hideLabel={typeof path.at(-1) === 'number'}
			placeholder={typeof path.at(-1) === 'number' ? '내용 입력' : undefined} description={field.description} {name} at={pointerOf(path)} {value} {change} breaks emphasis={field.emphasis}
			multiline={!heading && (value.includes('\n') || name === 'text' || name === 'description' || name === 'note')} />
	{:else if field.kind === 'number' && typeof value === 'number'}
		<InspectorInput part={context} paste={typeof path.at(-1) === 'number' ? (cells, selection) => paste(path, field, cells, selection) : undefined}
			landing={placed?.at === pointerOf(path) ? placed : undefined}
			label={field.label} description={field.description} {name} at={pointerOf(path)} {value} {change} number={field} />
	{:else if field.kind === 'media' && typeof value === 'string'}
		<InspectorMedia {context} label={field.label} description={field.description} kind={mediaKind(field.label, name, branch)} {value} {path} {crop} />
	{:else if field.kind === 'boolean' && typeof value === 'boolean'}
		<InspectorToggle label={field.label} description={field.description} {name} {value} {change} {disabled} />
	{:else if field.kind === 'select' || field.kind === 'color'}
		<InspectorChoice label={field.label} description={field.description} {name} value={String(value)} {disabled}
			options={field.options.map((option) => ({ value: option, label: optionName(option) }))} choose={(next) => change(next)} />
	{:else if field.kind === 'beat'}
		<InspectorChoice label={field.label} description={field.description} {name} value={String(value)} {disabled}
			options={[{ value: '0', label: '첫 장면' }, ...beats.map((_, i) => ({ value: String(i + 1), label: i + 2 + '번째 장면' }))]}
			choose={(next) => change(Number(next))} />
	{/if}
{/snippet}

{@render group(fields, props, [], example ? [example] : [])}

<style>
	.group-block + .group-block { border-top: 1px solid var(--border); padding-top: 0.75rem; }
	.fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 0.5rem; row-gap: 0.875rem; }
	.wide { grid-column: 1 / -1; display: grid; gap: 0.75rem; }
	@container (width < 14rem) { .fields { grid-template-columns: minmax(0, 1fr); } }
</style>
