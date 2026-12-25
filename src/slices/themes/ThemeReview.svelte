<script lang="ts">
	import { tick } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import ThumbsUp from '@lucide/svelte/icons/thumbs-up';
	import ThumbsDown from '@lucide/svelte/icons/thumbs-down';
	import Lock from '@lucide/svelte/icons/lock-keyhole';
	import type { ThemeMeta } from './theme.wire.ts';
	import type { ThemeReasons } from './theme.values.ts';
	import type { ThemeEditor } from './comparison.svelte.ts';
	import { changed, judgement, statuses } from './comparison.client.ts';

	let { theme, reasons, editor, writable }: {
		theme: ThemeMeta; reasons: ThemeReasons; editor?: ThemeEditor; writable: boolean;
	} = $props();
	let note: HTMLTextAreaElement | null = $state(null);
	const base = $derived(editor?.base?.value ?? theme);
	const fields = $derived(judgement(base, editor?.draft));
	const choices = $derived(fields.like === false ? reasons.dislike : reasons.like);
	const locked = $derived(!editor?.editable || !writable);
	const reversing = $derived(typeof base.marks?.like === 'boolean' && base.marks.like !== fields.like);
	const hint = $props.id();
	const pending = $derived(!editor?.saving && !!editor?.draft?.marks?.reasons?.length &&
		(editor.partial || !!editor.remote || !!editor.failure));

	function edit(values: Partial<typeof fields>) {
		editor?.change(changed(base, { ...fields, ...values }));
	}
	function toggle(word: string) {
		const current = fields.reasons;
		edit({ reasons: current.includes(word) ? current.filter((s) => s !== word) : [...current, word] });
	}
	function describe(value: ThemeMeta) {
		const data = judgement(value);
		const like = data.like === null ? '판정 없음' : data.like ? '좋아요' : '싫어요';
		return [statuses[data.status], like, ...data.reasons, data.note || '메모 없음'].join(' · ');
	}
	async function save(tag?: string) {
		const target = editor;
		const area = note;
		const button = document.activeElement;
		const selection = area && [area.selectionStart, area.selectionEnd, area.selectionDirection] as const;
		await target?.submit(tag);
		await tick();
		if (area?.isConnected && selection && (target?.failure || target?.remote || target?.readError || target?.partial)
			&& (document.activeElement === button || document.activeElement === document.body)) {
			area.focus({ preventScroll: true });
			area.setSelectionRange(...selection);
		}
	}
</script>

{#snippet unlock()}
	{#if !writable}<Button variant="outline" onclick={() => editor?.reload()}>다시 읽기</Button>{/if}
{/snippet}

<section aria-label={theme.name + ' 판정과 상태'} data-review={theme.id} class="review min-w-0 border border-border bg-muted p-3">
	<div class="review-fields">
		<div class="min-w-0 space-y-2">
			<h2 class="text-sm font-semibold">{theme.name} 판정</h2>
			<div class="flex flex-wrap gap-1">
				{#each [true, false] as like (like)}
					<Button variant={fields.like === like ? 'default' : 'outline'} aria-pressed={fields.like === like} disabled={locked}
						onclick={() => edit({ like: fields.like === like ? null : like, reasons: [] })}>
						{#if like}<ThumbsUp />좋아요{:else}<ThumbsDown />싫어요{/if}
					</Button>
				{/each}
			</div>
		</div>
		<fieldset class="min-w-0 space-y-2">
			<legend class="font-medium">까닭</legend>
			<div class="flex flex-wrap gap-1">
				{#if fields.like === null || reversing || !choices.length}
					<p class="py-1 text-muted-foreground">{reversing ? '판정을 저장하면 까닭이 비워집니다.' : fields.like === null ? '판정 후 고를 수 있습니다.' : '등록한 까닭이 없습니다.'}</p>
				{:else}
					{#each choices as word (word)}
						<Button variant={fields.reasons.includes(word) ? 'default' : 'outline'} disabled={locked}
							aria-pressed={fields.reasons.includes(word)} class="h-auto min-h-control max-w-full whitespace-normal" onclick={() => toggle(word)}>{word}</Button>
					{/each}
				{/if}
			</div>
		</fieldset>
		<label class="grid min-w-0 gap-2 font-medium">상태
			<select aria-label="상태" class="h-control rounded-md border border-input bg-background px-2 font-normal disabled:opacity-60"
				disabled={locked} value={fields.status} onchange={(e) => {
					const status = e.currentTarget.value;
					if (status === 'candidate' || status === 'adopted' || status === 'retired') edit({ status });
				}}>
				<option value="candidate">후보</option>
				<option value="adopted">채택</option>
				<option value="retired">은퇴</option>
			</select>
		</label>
		<label class="note grid min-w-0 gap-2 font-medium">메모
			<Textarea aria-label="메모" bind:ref={note} disabled={!writable && !editor?.draft}
				readonly={locked} value={fields.note} oninput={(e) => edit({ note: e.currentTarget.value })}
				class="min-h-13 resize-y py-1 font-normal" />
		</label>
		<div class="save flex flex-col gap-2">
			<span role="status" class="flex items-center gap-1 text-2xs text-muted-foreground">
				{#if !writable}<Lock class="size-3" />읽기 전용
				{:else if editor?.saving}저장 중
				{:else if editor?.saved}저장됨
				{:else if editor?.draft}저장 전
				{:else if !editor?.base}읽는 중
				{:else}변경 없음{/if}
			</span>
			<Button aria-describedby={pending ? hint : undefined}
				disabled={locked || !editor?.draft || !!editor?.remote || !!editor?.readError} onclick={() => save()}>저장</Button>
		</div>
	</div>
	{#if pending}
		{@const choice = fields.like ? '좋아요' : '싫어요'}
		<p id={hint} data-reason-notice aria-live="polite" class="mt-3 wrap-anywhere">
			{#if editor?.split && !locked && !editor.readError}
				내 초안을 저장하면 판정이 먼저 ‘{choice}’로 바뀝니다. 선택한 까닭({fields.reasons.join(' · ')})은 초안에 남습니다.
			{:else}
				‘{choice}’에 선택한 까닭({fields.reasons.join(' · ')})은 아직 초안입니다.
				{#if !editor?.remote && !locked && !editor?.readError}까닭을 확인한 뒤 저장을 눌러 주세요.{/if}
			{/if}
		</p>
	{/if}
	{#if editor?.readError}
		<p role="alert" class="mt-3">{editor.readError} <Button variant="outline" onclick={() => editor?.reload()}>다시 읽기</Button></p>
	{:else if editor?.remote}
		{@const other = editor.remote}
		<p role="alert" class="mt-3 wrap-anywhere">다른 곳에서 변경했습니다. {editor.failure} 서버 값 · {describe(other.value)}</p>
		<div class="mt-2 flex flex-wrap gap-2">
			<Button variant="outline" onclick={() => editor?.discard()}>서버 값 사용</Button>
			<Button aria-describedby={pending ? hint : undefined} disabled={locked} onclick={() => save(other.tag)}>내 초안 저장</Button>
			{@render unlock()}
		</div>
	{:else if editor?.failure}
		<p role="alert" class="mt-3">{editor.failure}
			{#if writable}<Button aria-describedby={pending ? hint : undefined} variant="outline" disabled={locked} onclick={() => save()}>다시 시도</Button>{/if}
			{@render unlock()}
		</p>
	{/if}
</section>
<style>
	.review { container-type: inline-size; }
	.review-fields {
		display: grid;
		grid-template-columns: minmax(10rem, 13rem) minmax(13rem, 1fr) 6rem minmax(12rem, 2fr) auto;
		align-items: start;
		gap: 1.25rem;
	}
	@container (max-width: 51rem) {
		.review-fields { grid-template-columns: 1fr auto; gap: 0.75rem; }
		fieldset, .note, .save { grid-column: 1 / -1; }
		label:not(.note) { grid-row: 1; grid-column: 2; }
		.save { flex-direction: row; align-items: center; justify-content: space-between; }
		.review :global(textarea) { min-height: 5.625rem; }
	}
	@container (max-width: 17rem) {
		.review-fields { grid-template-columns: 1fr; }
		label:not(.note) { grid-area: auto; }
	}
</style>
