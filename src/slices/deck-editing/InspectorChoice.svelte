<script lang="ts">
	import * as Field from '$hub-ui/ui/field/index.ts';
	import * as Select from '$hub-ui/ui/select/index.ts';
	import type { Option } from './inspector.client.ts';

	let { label, value, options, choose, disabled = false, fallback, onkeydown, name, description, counter }: {
		label: string; value: string; options: Option[]; choose: (next: string) => string;
		disabled?: boolean; fallback?: string; onkeydown?: (event: KeyboardEvent) => void; name?: string; counter?: string; description?: string | null;
	} = $props();
	const id = $props.id();
	let issue = $state('');
	const described = $derived(
		[description && '-description', issue && '-error'].filter(Boolean).map((end) => id + end).join(' ') || undefined
	);
	function select(next: string) {
		if (next !== value && options.some((item) => item.value === next)) issue = choose(next);
	}
</script>

<Field.Field class="min-w-0 gap-1">
	<Field.Label class={counter ? 'sr-only max-w-[1px]' : undefined} for={id}>{label}</Field.Label>
	{#if description}<Field.Description id={id + '-description'}>{description}</Field.Description>{/if}
	<Select.Root type="single" bind:value={() => value, select} disabled={disabled || !options.length}>
		<Select.Trigger {id} class={counter ? 'border-border px-1.5 text-2xs tabular-nums [@media(hover:none)]:min-h-11' : 'w-full data-[size=default]:h-8'} data-field={name} {onkeydown}
			aria-invalid={!!issue} aria-describedby={described}>
			<span class="truncate">{counter ?? options.find((item) => item.value === value)?.label ?? fallback ?? value}</span>
		</Select.Trigger>
		<Select.Content class="max-w-[min(24rem,90vw)]">
			{#each options as item (item.value)}
				<Select.Item value={item.value} label={item.label}>{item.label}</Select.Item>
			{/each}
		</Select.Content>
	</Select.Root>
	{#if issue}<Field.Error id={id + '-error'}>{issue}</Field.Error>{/if}
</Field.Field>
