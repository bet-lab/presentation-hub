<!-- 판정과 메모를 조건부로 저장한다. 반대 판정과 충돌하면 새 까닭의 저장은 따로 확인한다. -->
<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import SaveNotice from './SaveNotice.svelte';
	import { marking, reviseJudgment } from './browser.client.ts';
	import type { Editor } from './editor.svelte.ts';
	import type { LibraryItemJson, ItemPatchJson, ReasonsJson } from './catalog.client.ts';

	let { item, editor, reasons, settled }: {
		item: LibraryItemJson; editor: Editor<LibraryItemJson, ItemPatchJson>; reasons: ReasonsJson;
		/** 누른 저장이 끝났을 때 부른다. 그사이 다른 항목으로 넘어갔을 수 있다. */
		settled: (item: LibraryItemJson) => void;
	} = $props();

	const original = $derived(editor.base?.value ?? item);
	const latest = $derived(editor.remote?.value ?? original);
	const mark = $derived(marking(original, editor.draft, latest));
	/** 목록에 있는 이유 뒤에, 여기서 적어 고른 이유를 잇는다. */
	const options = $derived([...new Set([...(mark.like ? reasons.like : reasons.dislike), ...mark.reasons])]);
	const reversing = $derived(latest.marks?.like != null && latest.marks.like !== mark.like && !editor.split);
	const choice = $derived(mark.like ? '좋아요' : '싫어요');
	const pending = $derived(!editor.saving && !!editor.draft?.marks?.reasons?.length &&
		(editor.partial || !!editor.remote || !!editor.failure));
	const hint = $props.id();
	let typed = $state('');
	let section: HTMLElement;

	/** 9A는 방향을 반전하는 저장에서 까닭을 모두 비운다. */
	function update(next: Partial<typeof mark>) {
		editor.change(reviseJudgment(original, editor.draft, latest, next));
	}

	/** 적은 이유를 고른 이유에 넣는다. 목록에는 판정을 저장할 때 함께 더한다. */
	function write() {
		if (!editor.editable) return;
		const word = typed.trim().replace(/\s+/g, ' ');
		typed = '';
		if (word && !mark.reasons.includes(word)) update({ reasons: [...mark.reasons, word] });
	}

	/** 저장 단추가 사라지거나 비활성화되기 전에 상세 안에 초점을 둔다. */
	function submit(approved?: string) {
		const judged = item;
		const report = settled;
		section.focus({ preventScroll: true });
		void editor.submit(approved).then(() => report(judged));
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
	class="max-h-[45dvh] min-w-0 space-y-2 overflow-y-auto p-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring">
	<div class="flex flex-wrap items-center gap-2">
		<h3 id="library-mark-heading" class="text-sm font-semibold">판정</h3>
		<div class="flex flex-wrap gap-1" role="group" aria-label="좋아요 또는 싫어요">
			{#each [true, false] as like (like)}
				<ToggleButton pressed={mark.like === like}
					disabled={!editor.editable} onclick={() => vote(like)}>{like ? '좋아요' : '싫어요'}</ToggleButton>
			{/each}
		</div>
		<ToggleButton class="ml-auto" pressed={mark.favorite} disabled={!editor.editable}
			onclick={() => update({ favorite: !mark.favorite })}>즐겨찾기</ToggleButton>
	</div>
	{#if mark.like !== null}
		{#if reversing}<p>판정을 저장한 뒤 이유를 다시 고르세요.</p>
		{:else if !options.length && editor.editable}<p class="text-muted-foreground">고를 이유가 아직 없습니다. 적으면 다음부터 고를 수 있습니다.</p>{/if}
		<div class="flex flex-wrap items-center gap-1" role="group" aria-label="이유">
			{#each options as reason (reason)}
				{@const selected = mark.reasons.includes(reason)}
				<ToggleButton size="sm" pressed={selected} disabled={!editor.editable || reversing}
					onclick={() => update({ reasons: selected
						? mark.reasons.filter((word) => word !== reason) : [...mark.reasons, reason] })}>{reason}</ToggleButton>
			{/each}
			{#if !reversing}
				<form class="flex min-w-40 flex-1 gap-1" onsubmit={(event) => { event.preventDefault(); write(); }}>
					<!-- 엔터뿐 아니라 칸을 떠날 때도 넣는다. 적다 만 이유가 저장에서 빠지지 않는다. -->
					<Input aria-label="새 이유" placeholder="이유 직접 적기" maxlength={40} autocomplete="off" disabled={!editor.editable}
						class="[@media(hover:none)]:h-11" bind:value={typed} onchange={write} />
					<Button type="submit" variant="outline" class="[@media(hover:none)]:min-h-11" disabled={!editor.editable || !typed.trim()}>추가</Button>
				</form>
			{/if}
		</div>
	{/if}
	<div class="flex items-end gap-2">
		<label class="flex min-w-0 flex-1 items-start gap-2 font-medium">
			<span class="shrink-0 py-1 whitespace-nowrap [@media(hover:none)]:py-3">메모</span>
			<Textarea rows={1} class="max-h-32 min-h-control py-0.75 font-normal [@media(hover:none)]:min-h-11 [@media(hover:none)]:py-2.5" disabled={!editor.editable} value={mark.note}
				oninput={(event) => update({ note: event.currentTarget.value })} />
		</label>
		<Button class="[@media(hover:none)]:min-h-11" aria-describedby={pending ? hint : undefined} disabled={!editor.editable || !editor.draft || !!editor.remote || !!editor.readError}
			onclick={() => submit()}>판정 저장</Button>
	</div>
	{#if pending}
		<p id={hint} role="status" class="wrap-anywhere">
			{#if editor.split && editor.editable && !editor.readError}
				내 초안을 저장하면 판정이 먼저 ‘{choice}’로 바뀝니다. 선택한 이유({mark.reasons.join(' · ')})은 초안에 남습니다.
			{:else}
				‘{choice}’에 선택한 이유({mark.reasons.join(' · ')})은 아직 초안입니다.
			{/if}
			{#if !editor.remote && editor.editable && !editor.readError}이유를 확인하고 「판정 저장」을 누르세요.{/if}
		</p>
	{/if}
	<SaveNotice {editor} {describe} {submit} hint={pending ? hint : undefined} />
</section>
