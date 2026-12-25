<!-- 판정과 메모를 조건부로 저장한다. 반대 판정과 충돌하면 새 까닭의 저장은 따로 확인한다. -->
<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import SaveNotice from './SaveNotice.svelte';
	import { marking, reviseJudgment } from './browser.client.ts';
	import type { Editor } from './editor.svelte.ts';
	import type { LibraryItemJson, ItemPatchJson, ReasonsJson } from './catalog.client.ts';

	let { item, editor, reasons }: {
		item: LibraryItemJson; editor: Editor<LibraryItemJson, ItemPatchJson>; reasons: ReasonsJson;
	} = $props();

	const original = $derived(editor.base?.value ?? item);
	const latest = $derived(editor.remote?.value ?? original);
	const mark = $derived(marking(original, editor.draft, latest));
	const options = $derived(mark.like ? reasons.like : reasons.dislike);
	const reversing = $derived(latest.marks?.like != null && latest.marks.like !== mark.like && !editor.split);
	const choice = $derived(mark.like ? '좋아요' : '싫어요');
	const pending = $derived(!editor.saving && !!editor.draft?.marks?.reasons?.length &&
		(editor.partial || !!editor.remote || !!editor.failure));
	const hint = $props.id();
	let section: HTMLElement;

	/** 9A는 방향을 반전하는 저장에서 까닭을 모두 비운다. */
	function update(next: Partial<typeof mark>) {
		editor.change(reviseJudgment(original, editor.draft, latest, next));
	}

	/** 저장 단추가 사라지거나 비활성화되기 전에 상세 안에 초점을 둔다. */
	function submit(approved?: string) {
		section.focus({ preventScroll: true });
		void editor.submit(approved);
	}

	/** 선택했던 단추를 다시 누르면 미정이다. */
	function vote(like: boolean) {
		update({ like: mark.like === like ? null : like, reasons: [] });
	}

	/** 사용자에게 비교 중인 판의 모든 편집 칸을 읽어 준다. */
	function describe(value: LibraryItemJson) {
		const other = marking(value, null);
		return [other.like === null ? '미정' : other.like ? '좋아요' : '싫어요', ...other.reasons,
			other.favorite ? '즐겨찾기' : '즐겨찾기 해제', other.note || '메모 없음'].join(' · ');
	}
</script>

<section bind:this={section} tabindex="-1" aria-labelledby="library-mark-heading"
	class="min-w-0 space-y-3 border border-border bg-muted p-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
	<div class="flex flex-wrap items-center justify-between gap-2">
		<h3 id="library-mark-heading" class="text-sm font-semibold">판정</h3>
		<Button variant={mark.favorite ? 'secondary' : 'ghost'} aria-pressed={mark.favorite}
			disabled={!editor.editable} onclick={() => update({ favorite: !mark.favorite })}>즐겨찾기</Button>
	</div>
	<div class="flex flex-wrap gap-1" role="group" aria-label="좋아요 또는 싫어요">
		{#each [true, false] as like (like)}
			<ToggleButton pressed={mark.like === like}
				disabled={!editor.editable} onclick={() => vote(like)}>{like ? '좋아요' : '싫어요'}</ToggleButton>
		{/each}
	</div>
	{#if mark.like !== null && options.length}
		{#if reversing}<p>바뀐 판정을 저장한 다음 새 까닭을 고를 수 있습니다.</p>{/if}
		<div class="flex flex-wrap gap-1" role="group" aria-label="까닭">
			{#each options as reason (reason)}
				{@const selected = mark.reasons.includes(reason)}
				<Button size="sm" disabled={!editor.editable || reversing} variant={selected ? 'secondary' : 'outline'}
					aria-pressed={selected} onclick={() => update({ reasons: selected
						? mark.reasons.filter((word) => word !== reason) : [...mark.reasons, reason] })}>{reason}</Button>
			{/each}
		</div>
	{/if}
	<label class="grid gap-1.5 font-medium">
		메모
		<Textarea class="resize-y font-normal" disabled={!editor.editable} value={mark.note}
			oninput={(event) => update({ note: event.currentTarget.value })} />
	</label>
	{#if pending}
		<p id={hint} role="status" class="wrap-anywhere">
			{#if editor.split && editor.editable && !editor.readError}
				내 초안을 저장하면 판정이 먼저 ‘{choice}’로 바뀝니다. 선택한 까닭({mark.reasons.join(' · ')})은 초안에 남습니다.
			{:else}
				‘{choice}’에 선택한 까닭({mark.reasons.join(' · ')})은 아직 초안입니다.
			{/if}
			{#if !editor.remote && editor.editable && !editor.readError}까닭을 확인한 뒤 판정 저장을 눌러 주세요.{/if}
		</p>
	{/if}
	<Button aria-describedby={pending ? hint : undefined} disabled={!editor.editable || !editor.draft || !!editor.remote || !!editor.readError}
		onclick={() => submit()}>판정 저장</Button>
	<SaveNotice {editor} {describe} {submit} hint={pending ? hint : undefined} />
</section>
