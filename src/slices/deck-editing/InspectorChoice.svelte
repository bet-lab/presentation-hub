<script lang="ts">
	import * as Field from '$hub-ui/ui/field/index.ts';
	import * as Select from '$hub-ui/ui/select/index.ts';
	import type { Option } from './inspector.client.ts';

	let { label, value, options, choose, disabled = false, fallback, onkeydown, name, description }: {
		label: string; value: string; options: Option[]; choose: (next: string) => string;
		disabled?: boolean; fallback?: string; onkeydown?: (event: KeyboardEvent) => void; name?: string; description?: string | null;
	} = $props();
	const id = $props.id();
	/** 고른 값을 적용하지 못한 까닭. 칸에는 앞의 값이 그대로 있으므로 칸 자체를 잘못된 값으로 표시하지 않는다 */
	let issue = $state('');
	const described = $derived(
		[description && '-description', issue && '-error'].filter(Boolean).map((end) => id + end).join(' ') || undefined
	);
	function select(next: string) {
		if (next !== value && options.some((item) => item.value === next)) issue = choose(next);
	}
</script>

<Field.Field class="min-w-0 gap-1">
	<Field.Label for={id}>{label}</Field.Label>
	{#if description}<Field.Description id={id + '-description'}>{description}</Field.Description>{/if}
	<Select.Root type="single" bind:value={() => value, select} disabled={disabled || !options.length}>
		<Select.Trigger {id} class="w-full data-[size=default]:h-8 [@media(hover:none)]:h-11!" data-field={name} {onkeydown}
			aria-describedby={described}>
			<span class="truncate">{options.find((item) => item.value === value)?.label ?? fallback ?? value}</span>
		</Select.Trigger>
		<Select.Content class="max-w-[min(24rem,90vw)]">
			{#each options as item (item.value)}
				<Select.Item value={item.value} label={item.label} class="[@media(hover:none)]:min-h-11">{item.label}</Select.Item>
			{/each}
		</Select.Content>
	</Select.Root>
	{#if issue}<Field.Error id={id + '-error'}>{issue}</Field.Error>{/if}
</Field.Field>
