<!-- 판정과 메모를 한 번의 조건부 저장으로 보낸다. 수집 노트에는 손대지 않는다. -->
<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import SaveNotice from './SaveNotice.svelte';
	import { changes, marking } from './browser.client.ts';
	import type { Editor } from './editor.svelte.ts';
	import type { LibraryItemJson, ItemPatchJson, ReasonsJson } from './catalog.client.ts';

	let { item, editor, reasons }: {
		item: LibraryItemJson; editor: Editor<LibraryItemJson, ItemPatchJson>; reasons: ReasonsJson;
	} = $props();

	const original = $derived(editor.base?.value ?? item);
	const mark = $derived(marking(original, editor.draft));
	const options = $derived(mark.like ? reasons.like : reasons.dislike);
	const reversing = $derived(original.marks?.like != null && original.marks.like !== mark.like);

	/** 9A는 방향을 반전하는 저장에서 까닭을 모두 비운다. */
	function update(next: Partial<typeof mark>) {
		editor.change(changes(original, { ...mark, ...next }));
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

<section class="min-w-0 space-y-3 border border-border bg-muted p-3" aria-labelledby="library-mark-heading">
	<div class="flex flex-wrap items-center justify-between gap-2">
		<h3 id="library-mark-heading" class="text-sm font-semibold">판정</h3>
		<Button variant={mark.favorite ? 'secondary' : 'ghost'} aria-pressed={mark.favorite}
			disabled={!editor.editable} onclick={() => update({ favorite: !mark.favorite })}>즐겨찾기</Button>
	</div>
	<div class="flex flex-wrap gap-1" role="group" aria-label="좋아요 또는 싫어요">
		{#each [true, false] as like (like)}
			<Button variant={mark.like === like ? 'default' : 'outline'} aria-pressed={mark.like === like}
				disabled={!editor.editable} onclick={() => vote(like)}>{like ? '좋아요' : '싫어요'}</Button>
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
		<Textarea class="resize-y bg-background font-normal" disabled={!editor.editable} value={mark.note}
			oninput={(event) => update({ note: event.currentTarget.value })} />
	</label>
	<Button disabled={!editor.editable || !editor.draft || !!editor.remote || !!editor.readError}
		onclick={() => editor.submit()}>판정 저장</Button>
	<SaveNotice {editor} {describe} />
</section>
