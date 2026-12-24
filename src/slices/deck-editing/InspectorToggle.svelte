<script lang="ts">
	import * as Field from '$hub-ui/ui/field/index.ts';
	import type { Change } from './inspector.client.ts';

	let { label, value, change, name, description, disabled = false }: {
		label: string; value: boolean; change: Change; name: string; description?: string | null; disabled?: boolean;
	} = $props();
	const id = $props.id();
	let issue = $state('');
	const described = $derived(
		[description && '-description', issue && '-error'].filter(Boolean).map((end) => id + end).join(' ') || undefined
	);
</script>

<!-- 줄의 높이가 여백을 주므로 설명을 이름에 붙인다. -->
<Field.Field class="min-w-0 gap-0" data-invalid={issue ? true : undefined}>
	<label class="flex min-h-8 items-center gap-2">
		<input type="checkbox" data-field={name} {disabled} checked={value} aria-invalid={!!issue} aria-describedby={described}
			onchange={(event) => {
				issue = change(event.currentTarget.checked);
				if (issue) event.currentTarget.checked = value;
			}} />
		{label}
	</label>
	{#if description}<Field.Description id={id + '-description'}>{description}</Field.Description>{/if}
	{#if issue}<Field.Error id={id + '-error'}>{issue}</Field.Error>{/if}
</Field.Field>
