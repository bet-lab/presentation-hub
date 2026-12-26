<!-- 지난 판을 보는 동안 무대 위에 붙는 줄. 그 판으로 되돌리면 달라지는 것을 적고, 한 단계로 되돌린다. -->
<script lang="ts">
	import { untrack } from 'svelte';
	import { showResult } from '$hub-ui/parts/result-toast.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { EditorSession } from './editor-session.client.ts';
	import type { EditorView } from './editor.client.ts';
	import { clockIn, restoring } from './history.client.ts';
	import type { DeckSaveState } from './save.client.ts';

	let { view, session, save, offline, leave, close }: {
		view: EditorView; session: EditorSession; save: DeckSaveState; offline: boolean;
		/** 이력을 연 채 지금 판으로 돌아간다 */
		leave(): void;
		close(): void;
	} = $props();
	const clock = clockIn();
	let bar = $state<HTMLElement>();
	const commit = $derived(view.peek?.commit);
	const found = $derived(restoring(view, save, offline));
	const when = $derived(view.peek ? clock.full(view.peek.at, Date.now()) : '');
	/** 보이는 모양은 그대로 두고 누르는 자리만 44px로 넓힌다 */
	const tall = 'relative after:absolute after:inset-x-0 after:-inset-y-[11px] after:content-[""]';

	// 좁은 화면에서는 이력이 무대 아래에 있다. 판을 고르면 무대가 보이게 한다.
	$effect(() => {
		if (commit) untrack(() => bar)?.scrollIntoView({ block: 'nearest' });
	});

	function restore(op: Parameters<EditorSession['restore']>[0] | null | undefined) {
		if (!op) return;
		const [what, back] = op.kind === 'restoreDeck' ? [when + '의 덱', close] : ['이 슬라이드를 ' + when + '의 내용', leave];
		const message = what + '으로 되돌렸습니다.';
		if (!session.restore(op)) return;
		back();
		showResult(message, { id: 'deck-restore', action: { label: '취소', run: () => {
			// 초점이 알림에 남으면 바로 누른 ⌘Z가 편집기에 오지 않는다
			if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
			if (!session.takeBack(op)) showResult('그 뒤에 덱이 바뀌어 취소하지 않았습니다.', { id: 'deck-restore' });
		} } });
	}
</script>

{#if found}
	<div bind:this={bar} class="bar flex flex-wrap items-center gap-x-3 gap-y-2 border-b bg-muted px-3 py-2 text-xs" data-history-bar>
		<div class="min-w-0 grow">
			<p class="font-semibold" role="status">{when}의 덱</p>
			<p class="break-keep text-muted-foreground" id="history-outcome">{found.text}</p>
		</div>
		<div class="flex flex-wrap gap-x-1.5 gap-y-5">
			<Button variant="outline" size="sm" class={tall} onclick={leave}>지금 덱 보기</Button>
			<Button variant="outline" size="sm" class={tall} aria-describedby="history-outcome" disabled={!found.segment}
				onclick={() => restore(found.segment)}>이 슬라이드만 되돌리기</Button>
			<Button size="sm" class={tall} aria-describedby="history-outcome" disabled={!found.deck} onclick={() => restore(found.deck)}>이때로 되돌리기</Button>
		</div>
	</div>
{/if}

<style>
	/* 작은 폭에서는 화면 머리글과 편집 화면의 머리줄이 위에 붙어 있다. 스스로 보이게 굴릴 때 그 아래에 선다. */
	.bar { scroll-margin-top: calc(var(--spacing-bar) + var(--editor-bar, 0px)); }
</style>
