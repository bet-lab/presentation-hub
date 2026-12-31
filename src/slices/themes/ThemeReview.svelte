<!-- 고른 테마의 판정. 평소에는 이름과 좋아요·싫어요만 한 줄로 두고, 이름을 누르거나 판정을 고르면 이유·상태·지원 언어·메모를 편다. -->
<script lang="ts">
	import { tick } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ThumbsUp from '@lucide/svelte/icons/thumbs-up';
	import ThumbsDown from '@lucide/svelte/icons/thumbs-down';
	import Lock from '@lucide/svelte/icons/lock-keyhole';
	import type { ThemeMeta } from './theme.wire.ts';
	import type { ThemeReasons } from './theme.values.ts';
	import type { ThemeEditor } from './comparison.svelte.ts';
	import { changed, judgement, statuses } from './comparison.client.ts';
	import { suggestedThemeLanguage, themeLanguagesName, UNKNOWN_LANGUAGE } from './theme-language.wire.ts';

	let { theme, reasons, editor, writable, boxed, settled, open = $bindable() }: {
		theme: ThemeMeta; reasons: ThemeReasons; editor?: ThemeEditor; writable: boolean;
		/** 좁은 평가 상자에서는 접힌 안내를 숨긴다 */
		boxed: boolean;
		/** 누른 저장이 끝났을 때 부른다. 그사이 다른 테마로 넘어갔을 수 있다 */
		settled: (theme: ThemeMeta) => void;
		/** 이유·상태·메모까지 폈는지. 테마를 바꿔도 이어 간다 */
		open: boolean;
	} = $props();
	let note: HTMLTextAreaElement | null = $state(null);
	const base = $derived(editor?.base?.value ?? theme);
	const fields = $derived(judgement(base, editor?.draft));
	/** 이름이 --ko나 --en으로 끝날 때만 하는 제안. 골라 저장하기 전에는 적지 않는다 */
	const suggested = $derived(fields.languages.length ? undefined : suggestedThemeLanguage(theme.id));
	const choices = $derived(fields.like === false ? reasons.dislike : reasons.like);
	const locked = $derived(!editor?.editable || !writable);
	const reversing = $derived(typeof base.marks?.like === 'boolean' && base.marks.like !== fields.like);
	const hint = $props.id();
	const languageHint = hint + '-language';
	const pending = $derived(!editor?.saving && !!editor?.draft?.marks?.reasons?.length &&
		(editor.partial || !!editor.remote || !!editor.failure));

	function edit(values: Partial<typeof fields>) {
		editor?.change(changed(base, { ...fields, ...values }));
	}
	function vote(like: boolean) {
		open = true;
		edit({ like: fields.like === like ? null : like, reasons: [] });
	}
	function toggle(word: string) {
		const current = fields.reasons;
		edit({ reasons: current.includes(word) ? current.filter((s) => s !== word) : [...current, word] });
	}
	function describe(value: ThemeMeta) {
		const data = judgement(value);
		const like = data.like === null ? '평가 없음' : data.like ? '좋아요' : '싫어요';
		return [statuses[data.status], '지원 언어 ' + themeLanguagesName(data.languages), like, ...data.reasons, data.note || '메모 없음'].join(' · ');
	}
	async function save(tag?: string) {
		const [target, judged, report] = [editor, theme, settled];
		const area = note;
		const button = document.activeElement;
		const selection = area && [area.selectionStart, area.selectionEnd, area.selectionDirection] as const;
		await target?.submit(tag);
		report(judged);
		await tick();
		if (area?.isConnected && selection && (target?.failure || target?.remote || target?.readError || target?.partial)
			&& (document.activeElement === button || document.activeElement === document.body)) {
			area.focus({ preventScroll: true });
			area.setSelectionRange(...selection);
		}
	}
</script>

{#snippet unlock()}
	{#if !writable}<Button variant="outline" onclick={() => editor?.reload()}>다시 불러오기</Button>{/if}
{/snippet}

{#snippet saving()}
	<span role="status" class="flex items-center gap-1 text-2xs text-muted-foreground">
		{#if !writable}<Lock class="size-3" />읽기 전용
		{:else if editor?.saving}저장 중
		{:else if editor?.saved}저장됨
		{:else if editor?.draft}저장 전
		{:else if open}{editor?.base ? '변경 없음' : '읽는 중'}{/if}
	</span>
	{#if open || editor?.draft || editor?.saving || editor?.saved}
		<Button aria-describedby={pending ? hint : undefined} class="[@media(hover:none)]:min-h-11"
			disabled={locked || !editor?.draft || !!editor?.remote || !!editor?.readError} onclick={() => save()}>저장</Button>
	{/if}
{/snippet}

<div class="review min-w-0">
	<div class="flex flex-wrap items-center gap-x-4 gap-y-2">
		<h2 class="min-w-0 max-w-full text-sm font-semibold">
			<button type="button" aria-expanded={open} data-fold
				class="flex min-h-control max-w-full cursor-pointer items-center gap-1.5 rounded-sm text-left hover:underline focus-visible:outline-2 focus-visible:outline-ring [@media(hover:none)]:min-h-11"
				onclick={() => open = !open}>
				<ChevronDown class={['size-3.5 shrink-0 text-muted-foreground', open && 'rotate-180']} aria-hidden="true" />
				<span class="min-w-0 truncate">{theme.name} 평가</span>
				{#if !open}<span class={['inside shrink-0 text-2xs font-normal text-muted-foreground', boxed && 'hidden']}>이유 · 상태 · 언어 · 메모 · 요청</span>{/if}
			</button>
		</h2>
		<div class="flex gap-1">
			{#each [true, false] as like (like)}
				<ToggleButton pressed={fields.like === like} disabled={locked} onclick={() => vote(like)}>
					{#if like}<ThumbsUp />좋아요{:else}<ThumbsDown />싫어요{/if}
				</ToggleButton>
			{/each}
		</div>
		{#if !open}
			<div class="ml-auto flex items-center gap-2 empty:hidden">{@render saving()}</div>
		{/if}
	</div>
	{#if open}
	<div class="review-fields mt-2">
		<fieldset class="min-w-0 space-y-2">
			<legend class="font-medium">이유</legend>
			<div class="flex flex-wrap gap-1">
				{#if fields.like === null || reversing || !choices.length}
					<p class="py-1 text-muted-foreground">{reversing ? '평가를 저장하면 선택한 이유가 삭제됩니다.' : fields.like === null ? '평가한 뒤 고를 수 있습니다.' : '등록한 이유가 없습니다.'}</p>
				{:else}
					{#each choices as word (word)}
						<ToggleButton pressed={fields.reasons.includes(word)} disabled={locked}
							class="h-auto min-h-control max-w-full whitespace-normal" onclick={() => toggle(word)}>{word}</ToggleButton>
					{/each}
				{/if}
			</div>
		</fieldset>
		<label class="grid min-w-0 gap-2 font-medium">상태
			<NativeSelect aria-label="상태" disabled={locked} value={fields.status} onchange={(e) => {
					const status = e.currentTarget.value;
					if (status === 'candidate' || status === 'adopted' || status === 'retired') edit({ status });
				}}>
				<option value="candidate">후보</option>
				<option value="adopted">채택</option>
				<option value="retired">사용 안 함</option>
			</NativeSelect>
		</label>
		<label class="grid min-w-0 gap-2 font-medium">지원 언어
			<NativeSelect aria-label="지원 언어" aria-describedby={suggested ? languageHint : undefined} disabled={locked}
				value={fields.languages.length > 1 ? 'both' : fields.languages[0] ?? ''} onchange={(e) => {
					const language = e.currentTarget.value;
					if (language === 'both') edit({ languages: ['ko', 'en'] });
					else if (language === 'ko' || language === 'en') edit({ languages: [language] });
					else edit({ languages: [] });
				}}>
				{#if !base.languages?.length}<option value="">{UNKNOWN_LANGUAGE}</option>{/if}
				<option value="ko">한국어</option>
				<option value="en">영어</option>
				<option value="both">한국어, 영어</option>
			</NativeSelect>
			{#if suggested}<span id={languageHint} class="text-2xs font-normal text-pretty text-muted-foreground">테마 ID를 보면 {suggested === 'ko' ? '한국어' : '영어'}용으로 보입니다.</span>{/if}
		</label>
		<label class="note grid min-w-0 gap-2 font-medium">메모
			<Textarea aria-label="메모" bind:ref={note} disabled={!writable && !editor?.draft}
				readonly={locked} value={fields.note} oninput={(e) => edit({ note: e.currentTarget.value })}
				class="min-h-13 resize-y py-1 font-normal" />
		</label>
		<div class="save flex flex-col gap-2">{@render saving()}</div>
	</div>
	{/if}
	{#if pending}
		{@const choice = fields.like ? '좋아요' : '싫어요'}
		<p id={hint} data-reason-notice aria-live="polite" class="mt-3 wrap-anywhere">
			{#if editor?.split && !locked && !editor.readError}
				내가 쓴 값을 저장하면 평가가 먼저 ‘{choice}’로 바뀝니다. 선택한 이유({fields.reasons.join(' · ')})는 저장하지 않은 채 남습니다.
			{:else}
				‘{choice}’에 선택한 이유({fields.reasons.join(' · ')})는 아직 저장하지 않았습니다.
				{#if !editor?.remote && !locked && !editor?.readError}이유를 확인하고 저장을 누르세요.{/if}
			{/if}
		</p>
	{/if}
	{#if editor?.readError}
		<p role="alert" class="mt-3">{editor.readError} <Button variant="outline" onclick={() => editor?.reload()}>다시 불러오기</Button></p>
	{:else if editor?.remote}
		{@const other = editor.remote}
		<p role="alert" class="mt-3 wrap-anywhere">다른 곳에서 변경했습니다. {editor.failure} 저장된 값 · {describe(other.value)}</p>
		<div class="mt-2 flex flex-wrap gap-2">
			<Button variant="outline" onclick={() => editor?.discard()}>저장된 값 쓰기</Button>
			<Button aria-describedby={pending ? hint : undefined} disabled={locked} onclick={() => save(other.tag)}>내가 쓴 값 저장</Button>
			{@render unlock()}
		</div>
	{:else if editor?.failure}
		<p role="alert" class="mt-3">{editor.failure}
			{#if writable}<Button aria-describedby={pending ? hint : undefined} variant="outline" disabled={locked} onclick={() => save()}>다시 시도</Button>{/if}
			{@render unlock()}
		</p>
	{/if}
</div>
<style>
	.review { container-type: inline-size; }
	.review-fields {
		display: grid;
		grid-template-columns: minmax(13rem, 1fr) 6rem 8rem minmax(12rem, 2fr) auto;
		align-items: start;
		gap: 1.25rem;
	}
	@container (max-width: 46rem) {
		.inside { display: none; }
	}
	@container (max-width: 51rem) {
		.review-fields { grid-template-columns: 1fr 1fr; gap: 0.75rem; }
		fieldset, .note, .save { grid-column: 1 / -1; }
		.save { flex-direction: row; align-items: center; justify-content: space-between; }
		.review :global(textarea) { min-height: 5.625rem; }
	}
	@container (max-width: 17rem) {
		.review-fields { grid-template-columns: 1fr; }
	}
</style>
