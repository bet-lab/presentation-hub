<script lang="ts">
	import * as Field from '$hub-ui/ui/field/index.ts';
	import * as Select from '$hub-ui/ui/select/index.ts';
	import type { Option } from './inspector.client.ts';

	let { label, value, options, choose, disabled = false, fallback, onkeydown, name }: {
		label: string; value: string; options: Option[]; choose: (next: string) => string;
		disabled?: boolean; fallback?: string; onkeydown?: (event: KeyboardEvent) => void; name?: string;
	} = $props();
	const id = $props.id();
	let issue = $state('');
	function select(next: string) {
		if (next !== value && options.some((item) => item.value === next)) issue = choose(next);
	}
</script>

<Field.Field class="min-w-0 gap-1">
	<Field.Label for={id}>{label}</Field.Label>
	<Select.Root type="single" bind:value={() => value, select} disabled={disabled || !options.length}>
		<Select.Trigger {id} class="w-full data-[size=default]:h-8" data-field={name} {onkeydown}
			aria-invalid={!!issue} aria-describedby={issue ? id + '-error' : undefined}>
			<span class="truncate">{options.find((item) => item.value === value)?.label ?? fallback ?? value}</span>
		</Select.Trigger>
		<Select.Content class="max-w-[min(24rem,90vw)]">
			{#each options as item (item.value)}
				<Select.Item value={item.value} label={item.label}>{item.label}</Select.Item>
			{/each}
		</Select.Content>
	</Select.Root>
	{#if issue}<Field.Error id={id + '-error'}>{issue}</Field.Error>{/if}
</Field.Field>
