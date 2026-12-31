<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input as TextInput } from '$hub-ui/ui/input/index.ts';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { fields, fontChoices, inputValue, originalValue, type DraftName, type Input } from './theme-draft.client.ts';
	import type { ThemeSpec } from './theme-spec.client.ts';

	let { spec, input, errors, notices, changed, restricted, fontMissing, change, cancel }: {
		spec: ThemeSpec; input: Input; errors: Input; notices: Input; changed: boolean; restricted: string; fontMissing: boolean;
		change(name: DraftName, text?: string): void; cancel(): void;
	} = $props();
	const id = $props.id();
	const choices = $derived(fontChoices(spec));
	const fontLabel = (text: string) => choices.find((choice) => choice.value === text)?.name ?? text;
</script>

<section data-theme-draft aria-label="테마 초안" class="min-w-0 space-y-3 text-xs">
	<div class="flex flex-wrap items-center justify-between gap-2">
		<h3 class="text-sm font-semibold">테마 초안</h3>
		<Button variant="outline" class="[@media(hover:none)]:min-h-11" onclick={cancel}>초안 취소</Button>
	</div>
	<p class="text-muted-foreground">{restricted}초안은 저장되지 않습니다. 새로고침하거나 테마 화면을 떠나면 사라집니다.</p>
	{#if changed}<p role="alert">원본이 바뀌었습니다. 입력한 값은 그대로 두고 나머지는 새 원본을 따릅니다.</p>{/if}
	{#if fontMissing}<p role="alert">글꼴을 불러오지 못했습니다. 미리보기에 대체 글꼴을 씁니다.</p>{/if}
	<div class="grid grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)_auto] items-center gap-x-2 gap-y-2 tabular-nums">
		{#each fields as [name, label] (name)}
			{const font = $derived(name === '--font-heading' || name === '--font-sans')}
			{const color = $derived(name.startsWith('--color-'))}
			{const original = $derived(originalValue(spec, name))}
			{const initial = $derived(inputValue(spec, name))}
			{const value = $derived(input[name] ?? initial)}
			{const error = $derived(errors[name])}
			{const notice = $derived(notices[name])}
			{const key = $derived(id + name)}
			<label for={key} class="min-w-0 font-semibold">{label}
				<span class="block text-2xs font-normal text-muted-foreground">원본 {font ? fontLabel(original) : original}</span>
			</label>
			{#if font}
				<NativeSelect id={key} aria-label={label} {value} aria-invalid={!!error} aria-describedby={error || notice ? key + '-message' : undefined}
					onchange={(e) => change(name, e.currentTarget.value)}>
					{#if !choices.some((choice) => choice.value === value)}<option disabled {value}>{fontLabel(value)}</option>{/if}
					{#each choices as choice (choice.label)}<option value={choice.value}>{choice.label}</option>{/each}
				</NativeSelect>
			{:else}
				<div class="relative min-w-0">
					<TextInput id={key} aria-label={label} {value} inputmode={color ? 'text' : 'decimal'} spellcheck={false}
						aria-invalid={!!error} aria-describedby={error || notice ? key + '-message' : undefined}
						class={['[@media(hover:none)]:h-11', color ? 'pl-7' : 'pr-7']}
						oninput={(e) => change(name, e.currentTarget.value)} />
					{#if color}
						<span class="pointer-events-none absolute top-1/2 left-2 size-3 -translate-y-1/2 rounded-sm border" style:background-color={error ? undefined : value}></span>
					{:else if input[name] !== undefined || original.endsWith('px')}
						<span class="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-2xs text-muted-foreground">px</span>
					{/if}
				</div>
			{/if}
			<Button variant="ghost" class="[@media(hover:none)]:min-h-11 [@media(hover:none)]:min-w-11" aria-label={label + ' 초기화'}
				disabled={value === initial} onclick={() => change(name)}>초기화</Button>
			{#if error}
				<p id={key + '-message'} role="alert" class="col-span-full text-destructive">{error}</p>
			{:else if notice}
				<p id={key + '-message'} role="status" class="col-span-full">{notice}</p>
			{/if}
		{/each}
	</div>
</section>
