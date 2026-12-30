<script lang="ts">
	import * as Field from '$hub-ui/ui/field/index.ts';
	import InspectorChoice from './InspectorChoice.svelte';
	import InspectorInput from './InspectorInput.svelte';
	import InspectorList from './InspectorList.svelte';
	import InspectorMedia from './InspectorMedia.svelte';
	import InspectorToggle from './InspectorToggle.svelte';
	import { changeProp, initialValue, mediaKind, optionName, replace, sameSelection, type FieldPath, type InspectorContext } from './inspector.client.ts';
	import type { PasteEdit } from './editor.client.ts';
	import { pasteCells, type CellField } from './paste.client.ts';
	import type { ItemShift } from './edit.client.ts';
	import type { JsonObject, JsonValue } from './format.wire.ts';
	import { pointerOf } from './overlay.values.ts';
	import type { FieldJson } from './ports.ts';
	import { isJsonObject } from './props.values.ts';

	let { context, fields, props, example }: {
		context: InspectorContext; fields: Record<string, FieldJson>; props: JsonObject; example?: JsonObject;
	} = $props();
	const disabled = $derived(!context.view.writable);
	const beats = $derived(context.view.segment?.beats ?? []);
	const update = (path: FieldPath) => (value: JsonValue, preview = false, shift?: ItemShift) => changeProp(context, path, value, preview, shift);
	// 항목 수가 바뀌면 입력 부품은 새로 생긴다. 한 칸에 넣는 선택은 그 위에서 붙인 자리에만 남긴다.
	let choice = $state.raw<{ at: string; revision: number; split: PasteEdit | undefined; single: PasteEdit } | null>(null);
	function paste(path: FieldPath, field: CellField, raw: string) {
		choice = null;
		const { view, actions } = context;
		const { segment } = view;
		if (!segment || !actions.paste || !sameSelection(view, actions.current())) return '편집하던 칸이 바뀌었습니다.';
		const next = pasteCells(segment.props, path, field, raw);
		if (typeof next === 'string') return next;
		// 같은 내용을 나눠 넣었으면 이력은 만들지 않고 한 칸에 넣는 선택만 준다.
		const split: PasteEdit | undefined = next === segment.props ? undefined : { kind: 'setProps', id: segment.id, props: next };
		const issue = split ? actions.paste(split) : '';
		if (!issue && field.kind === 'text') {
			const all = replace(segment.props, path, raw.replace(/\r\n?/g, '\n'));
			if (isJsonObject(all)) choice = {
				at: pointerOf(path), revision: actions.current().revision, split, single: { kind: 'setProps', id: segment.id, props: all }
			};
		}
		return issue;
	}
	function combine() {
		const last = choice;
		choice = null;
		if (!last || last.revision !== context.actions.current().revision) return '붙여넣은 뒤 내용이 바뀌었습니다.';
		return context.actions.paste?.(last.single, last.split) ?? '지금은 붙여넣을 수 없습니다.';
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
	{#each groupNames as section (section.id)}
		{@const entries = Object.entries(declarations).filter(([, field]) => section.kinds.includes(field.kind))}
		{#if entries.length}
			<div class={['grid min-w-0 gap-2', !path.length && 'group-block']} data-field-group={section.id}>
				{#if section.title}<h3 class="font-semibold">{section.title}</h3>{/if}
				<div class="fields">
					{#each entries as [key, field], position (key)}
						<div class="min-w-0" class:wide={field.description !== null || !['color','select','number','beat'].includes(field.kind)}>
							{@render single(field, key, object[key], [...path, key], samples.flatMap((sample) => Object.hasOwn(sample, key) ? [sample[key]] : []), branch, position === 0)}
						</div>
					{/each}
				</div>
			</div>
		{/if}
	{/each}
{/snippet}

{#snippet single(field: FieldJson, name: string, value: JsonValue, path: FieldPath, examples: JsonValue[], branch?: string, first = true)}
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
		<InspectorInput part={context} paste={typeof path.at(-1) === 'number' ? (raw) => paste(path, field, raw) : undefined}
			combine={choice?.revision === context.view.revision && choice.at === pointerOf(path) ? combine : undefined}
			label={textLabel(field.label, path)} hideLabel={typeof path.at(-1) === 'number'}
			placeholder={typeof path.at(-1) === 'number' ? '내용 입력' : undefined} description={field.description} {name} at={pointerOf(path)} {value} {change} breaks
			multiline={!heading && (value.includes('\n') || name === 'text' || name === 'description' || name === 'note')} />
	{:else if field.kind === 'number' && typeof value === 'number'}
		<InspectorInput part={context} paste={typeof path.at(-1) === 'number' ? (raw) => paste(path, field, raw) : undefined}
			label={field.label} description={field.description} {name} at={pointerOf(path)} {value} {change} number={field} />
	{:else if field.kind === 'media' && typeof value === 'string'}
		<InspectorMedia {context} label={field.label} description={field.description} kind={mediaKind(field.label, name, branch)} {value} {change} />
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
