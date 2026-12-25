<script lang="ts">
	import * as Field from '$hub-ui/ui/field/index.ts';
	import InspectorChoice from './InspectorChoice.svelte';
	import InspectorInput from './InspectorInput.svelte';
	import InspectorList from './InspectorList.svelte';
	import InspectorMedia from './InspectorMedia.svelte';
	import InspectorToggle from './InspectorToggle.svelte';
	import { changeProp, initialValue, mediaKind, optionName, relatedMedia, type FieldPath, type InspectorContext } from './inspector.client.ts';
	import type { ItemShift } from './edit.client.ts';
	import type { JsonObject, JsonValue } from './format.wire.ts';
	import type { FieldJson } from './ports.ts';
	import { isJsonObject } from './props.values.ts';

	let { context, fields, props, example }: {
		context: InspectorContext; fields: Record<string, FieldJson>; props: JsonObject; example?: JsonObject;
	} = $props();
	type Related = ReturnType<typeof relatedMedia>;
	const preferred = $derived(context.library?.assets.find((row) => row.id === context.view.asset));
	const disabled = $derived(!context.view.writable);
	const beats = $derived(context.view.segment?.beats ?? []);
	const update = (path: FieldPath) => (value: JsonValue, preview = false, shift?: ItemShift) => changeProp(context, path, value, preview, shift);
	const groupNames = [
		{ id: 'list', title: '', kinds: ['list', 'variant'] },
		{ id: 'text', title: '글과 모양', kinds: ['text', 'color', 'select', 'boolean'] },
		{ id: 'media', title: '', kinds: ['media'] },
		{ id: 'number', title: '수치와 등장', kinds: ['number', 'beat'] }
	];
</script>

{#snippet group(declarations: Record<string, FieldJson>, object: JsonObject, path: FieldPath, samples: JsonObject[], branch?: string, related?: Related)}
	{#each groupNames as section (section.id)}
		{@const entries = Object.entries(declarations).filter(([, field]) => section.kinds.includes(field.kind))}
		{#if section.id === 'media' && related}
			{#key related.index}
				<InspectorMedia {context} label={related.label} description={related.description} kind={related.kind} value={related.value}
					change={update([...path.slice(0, -1), related.index, related.key])} />
			{/key}
		{/if}
		{#if entries.length}
			<div class="grid min-w-0 gap-2" data-field-group={section.id}>
				{#if section.title}<h3 class="font-semibold">{section.title}</h3>{/if}
				<div class="fields">
					{#each entries as [key, field] (key)}
						<div class="min-w-0" class:wide={field.description !== null || !['color','select','number','beat'].includes(field.kind)}>
							{@render single(field, key, object[key], [...path, key], samples.flatMap((sample) => Object.hasOwn(sample, key) ? [sample[key]] : []), branch)}
						</div>
					{/each}
				</div>
			</div>
		{/if}
	{/each}
{/snippet}

{#snippet single(field: FieldJson, name: string, value: JsonValue, path: FieldPath, examples: JsonValue[], branch?: string, related?: Related)}
	{@const change = update(path)}
	{#if field.kind === 'list' && Array.isArray(value)}
		{@const samples = examples.flatMap((example) => Array.isArray(example) ? example : [])}
		<InspectorList {context} {name} {path} description={field.description} field={field.item} items={value} examples={samples} {change}>
			{#snippet children(index)}
				{@render single(field.item, name, value[index], [...path, index], samples, branch, relatedMedia(field.item, value, index, preferred))}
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
			{@render group(field.cases[tag], value, path, examples.filter(isJsonObject).filter((item) => item[field.tag] === tag), tag, related)}
		{/key}
	{:else if field.kind === 'text' && typeof value === 'string'}
		<InspectorInput part={context} label={field.label} description={field.description} {name} {value} {change} multiline={value.includes('\n') || name === 'text' || name === 'description' || name === 'note'} />
	{:else if field.kind === 'number' && typeof value === 'number'}
		<InspectorInput part={context} label={field.label} description={field.description} {name} {value} {change} number={field} />
	{:else if field.kind === 'media' && typeof value === 'string'}
		<InspectorMedia {context} label={field.label} description={field.description} kind={mediaKind(field.label, name, branch)} {value} {change} />
	{:else if field.kind === 'boolean' && typeof value === 'boolean'}
		<InspectorToggle label={field.label} description={field.description} {name} {value} {change} {disabled} />
	{:else if field.kind === 'select' || field.kind === 'color'}
		<InspectorChoice label={field.label} description={field.description} {name} value={String(value)} {disabled}
			options={field.options.map((option) => ({ value: option, label: optionName(option) }))} choose={(next) => change(next)} />
	{:else if field.kind === 'beat'}
		<InspectorChoice label={field.label} description={field.description} {name} value={String(value)} {disabled}
			options={[{ value: '0', label: '도착' }, ...beats.map((_, i) => ({ value: String(i + 1), label: '멈춤점 ' + (i + 1) }))]}
			choose={(next) => change(Number(next))} />
	{/if}
{/snippet}

{@render group(fields, props, [], example ? [example] : [])}

<style>
	.fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.5rem; }
	.wide { grid-column: 1 / -1; display: grid; gap: 0.75rem; }
	@container (width < 14rem) { .fields { grid-template-columns: minmax(0, 1fr); } }
</style>
