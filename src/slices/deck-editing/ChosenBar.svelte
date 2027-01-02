<!-- 여러 장을 고르는 동안 목록 아래에 서는 줄. 몇 장인지 적고, 고른 것을 버전으로 합치거나 선택을 푼다. -->
<script lang="ts">
	import Combine from '@lucide/svelte/icons/combine';
	import X from '@lucide/svelte/icons/x';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { shortcut } from './editor-clipboard.client.ts';
	import type { EditorPart } from './editor.client.ts';
	import { mergeSelection, mergeText } from './segment-merge.svelte.ts';

	let { view, actions, class: touch, hint, clear, keep }: EditorPart & { class: string; hint: string; clear(): void; keep(): void } = $props();
	const merging = $derived(mergeText(view));
</script>

<div class="flex flex-wrap items-center gap-1 border-t bg-background px-2 py-1.5" role="group" aria-label="고른 슬라이드" data-chosen-bar>
	<div class="mr-auto grid pl-1 tabular-nums" role="status">
		<strong class="font-semibold" data-chosen-count>{view.chosen.length}장 선택</strong>
		{#if hint}<span class="text-xs text-muted-foreground">{hint}</span>{/if}
	</div>
	<Button class={touch} disabled={!merging.ready} title={`${merging.text} (${shortcut('G')})`} data-merge-takes
		onclick={() => mergeSelection({ view: actions.current(), actions }, keep)}><Combine aria-hidden="true" />버전으로 합치기</Button>
	<Button variant="ghost" size="icon" class={touch} aria-label="선택 해제" title="선택 해제 (Esc)" onclick={clear}><X aria-hidden="true" /></Button>
	{#if merging.stuck}<p class="w-full px-1 text-xs/normal wrap-anywhere text-muted-foreground" data-merge-stuck>{merging.text}</p>{/if}
</div>
