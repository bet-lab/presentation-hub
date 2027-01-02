<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input as TextInput } from '$hub-ui/ui/input/index.ts';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { fields, fontChoices, inputValue, originalValue, type DraftName, type Input } from './theme-draft.client.ts';
	import type { CandidateForm } from './theme-candidate.svelte.ts';
	import type { ThemeSpec } from './theme-spec.client.ts';

	let { workspace, spec, input, errors, notices, changed, restricted, fontMissing, change, cancel, candidate, previewReady, tag, accept, save, canOpen, open }: {
		workspace: string | null; spec: ThemeSpec; input: Input; errors: Input; notices: Input; changed: boolean; restricted: string; fontMissing: boolean;
		candidate: CandidateForm; previewReady: boolean; canOpen: boolean; tag: string | null;
		accept(): void; save(): void; open(id: string): void;
		change(name: DraftName, text?: string): void; cancel(): void;
	} = $props();
	const id = $props.id();
	const form = $derived(candidate.form);
	const stale = $derived(changed || form.tag !== tag);
	const blocked = $derived(form.pending || !!restricted || !form.name.trim() || !form.id.trim() || (!form.retry && (!previewReady || stale)));
	const choices = $derived(fontChoices(spec));
	const fontLabel = (text: string) => choices.find((choice) => choice.value === text)?.name ?? text;
</script>

<section data-theme-draft aria-label="테마 초안" class="min-w-0 space-y-3 text-xs">
	<div class="flex flex-wrap items-center justify-between gap-2">
		<h3 class="text-sm font-semibold">테마 초안</h3>
		<Button variant="outline" class="[@media(hover:none)]:min-h-11" disabled={form.pending} onclick={cancel}>초안 취소</Button>
	</div>
	{#if restricted}<p class="text-muted-foreground">{restricted}</p>{/if}
	{#if form.saved}
		<div class="flex flex-wrap items-center justify-between gap-2">
			<p role="status" class="min-w-0 wrap-anywhere">{workspace ? '‘' + workspace + '’ 실험' : '라이브'}에 ‘{form.name}’ 후보를 저장했습니다.</p>
			<Button class="[@media(hover:none)]:min-h-11" disabled={!canOpen} onclick={() => open(form.saved)}>후보 열기</Button>
		</div>
	{:else if !restricted || form.id || form.name || form.problem}
		<form class="space-y-2" onsubmit={(event) => { event.preventDefault(); if (!blocked) save(); }}>
			<div class="grid grid-cols-2 gap-2">
				<label class="space-y-1 font-medium">후보 ID
					<TextInput class="[@media(hover:none)]:h-11" aria-label="후보 ID" autocapitalize="none" spellcheck={false}
						disabled={form.pending} value={form.id} oninput={(e) => { candidate.edited(); form.id = e.currentTarget.value; }} />
				</label>
				<label class="space-y-1 font-medium">후보 이름
					<TextInput class="[@media(hover:none)]:h-11" aria-label="후보 이름"
						disabled={form.pending} value={form.name} oninput={(e) => { candidate.edited(); form.name = e.currentTarget.value; }} />
				</label>
			</div>
			<Button type="submit" class="w-full [@media(hover:none)]:min-h-11" disabled={blocked}>
				{form.pending ? '검사하고 저장하는 중…' : form.retry ? '다시 시도' : '새 후보로 저장'}
			</Button>
			{#if form.problem}<p role="alert" class="text-destructive">{form.problem}</p>{/if}
		</form>
	{/if}
	<p class="text-muted-foreground">저장하지 않은 초안은 새로고침하거나 테마 화면을 떠나면 사라집니다.</p>
	{#if stale}
		<p role="alert">{changed ? '원본이 바뀌었습니다. 입력한 값은 그대로 두고 나머지는 새 원본을 따릅니다.' : '테마 기록이나 글꼴 파일이 바뀌었습니다.'}</p>
		{#if !restricted && !form.retry && !form.saved}
			<Button variant="outline" class="[@media(hover:none)]:min-h-11" disabled={form.pending} onclick={accept}>새 원본 확인</Button>
		{/if}
	{/if}
	{#if fontMissing}<p role="alert">글꼴을 불러오지 못했습니다. 미리보기에 대체 글꼴을 씁니다.</p>{/if}
	<fieldset disabled={form.pending} class="grid min-w-0 grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)_auto] items-center gap-x-2 gap-y-2 tabular-nums">
		{#each fields as [name, label] (name)}
			{const font = $derived(name === '--font-heading' || name === '--font-sans')}
			{const color = $derived(name.startsWith('--color-'))}
			{const original = $derived(originalValue(spec, name))}
			{const value = $derived(input[name] ?? inputValue(spec, name))}
			{const error = $derived(errors[name])}
			{const notice = $derived(notices[name])}
			{const key = $derived(id + name)}
			<label for={key} class="min-w-0 font-semibold">{label}
				<span class="block text-2xs font-normal text-muted-foreground">원본 {font ? fontLabel(original) : original}</span>
			</label>
			{#if font}
				<NativeSelect id={key} aria-label={label} {value} aria-invalid={!!error} aria-describedby={error || notice ? key + '-message' : undefined}
					onchange={(e) => change(name, e.currentTarget.value)}>
					{#if !choices.some((choice) => choice.value === value)}<option disabled {value}>현재 테마에 없는 글꼴</option>{/if}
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
				disabled={input[name] === undefined} onclick={() => change(name)}>초기화</Button>
			{#if error}
				<p id={key + '-message'} role="alert" class="col-span-full text-destructive">{error}</p>
			{:else if notice}
				<p id={key + '-message'} role="status" class="col-span-full">{notice}</p>
			{/if}
		{/each}
	</fieldset>
</section>
