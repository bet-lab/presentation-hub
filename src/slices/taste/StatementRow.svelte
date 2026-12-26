<!-- 글을 고쳐 쓰면 확인 상태가 된다. 조합 중 Enter는 문장 입력에 남겨 둔다. -->
<script lang="ts">
	import { tick, type Snippet } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Textarea } from '$hub-ui/ui/textarea/index.ts';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import type { TasteStatementJson } from './statement.wire.ts';

	type Patch = { text: string } | { state: 'confirmed' | 'rejected' };
	let { item, draft, editable, locked, change, save, children }: {
		item: Pick<TasteStatementJson, 'text' | 'basis' | 'from' | 'state'>;
		draft: Patch | null; editable: boolean; locked: boolean;
		change: (patch: Patch | null) => void; save: () => void; children: Snippet;
	} = $props();

	const labels = { open: '확인 전', confirmed: '확인됨', rejected: '거절됨' };
	const decision = $derived(draft && 'state' in draft ? draft.state : item.state);
	let editButton: HTMLElement | null = $state(null);
	let field: HTMLTextAreaElement | null = $state(null);

	/** 편집 시작과 취소에서 사라지는 단추의 초점을 옮긴다. */
	async function edit(start: boolean) {
		change(start ? { text: item.text } : null);
		await tick();
		(start ? field : editButton)?.focus();
	}

	/** 선택한 상태만 저장한다. */
	function decide(value: 'confirmed' | 'rejected') {
		change({ state: value });
		save();
	}
</script>

<article class="min-w-0 space-y-2 p-3" aria-label={item.text}>
	<p class="text-muted-foreground">{item.basis === 'said' ? '직접 말한 취향' : '추정한 취향'} · {labels[decision]}</p>
	{#if draft && 'text' in draft}
		<label class="grid gap-1">
			취향 메모
			<Textarea bind:ref={field} rows={2} value={draft.text} disabled={!editable}
				oninput={(event) => change({ text: event.currentTarget.value })} />
		</label>
		<Button disabled={!editable || locked || !draft.text.trim()} onclick={save}>확인</Button>
		<Button variant="ghost" disabled={!editable} onclick={() => edit(false)}>취소</Button>
	{:else}
		<p class="font-medium">{item.text}</p>
		{#if item.from}<p class="text-muted-foreground">근거 · {item.from}</p>{/if}
		<div class="flex flex-wrap gap-1">
			<ToggleButton disabled={!editable || locked || decision === 'confirmed'} pressed={decision === 'confirmed'}
				onclick={() => decide('confirmed')}>확인</ToggleButton>
			<ToggleButton disabled={!editable || locked || decision === 'rejected'} pressed={decision === 'rejected'}
				onclick={() => decide('rejected')}>거절</ToggleButton>
			<Button bind:ref={editButton} variant="ghost" class="[@media(hover:none)]:min-h-11" disabled={!editable || locked} onclick={() => edit(true)}>수정</Button>
		</div>
	{/if}
	{@render children()}
</article>
