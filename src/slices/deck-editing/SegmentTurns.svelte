<!-- 무대 머리줄에서 앞뒤 구간으로 가는 단추와 지금 구간의 번호. 목록의 검색과 상관없이 덱의 차례로 간다 -->
<script lang="ts">
	import { tick } from 'svelte';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { EditorPart } from './editor.client.ts';
	import { stepSegment } from './segment-moves.client.ts';
	import { segmentName } from './segment-reference.client.ts';

	let { view, actions, disabled }: EditorPart & { disabled: boolean } = $props();
	let back = $state<HTMLButtonElement | null>(null);
	let onward = $state<HTMLButtonElement | null>(null);
	let speech = $state('');
	const index = $derived(view.deck.segments.findIndex(({ id }) => id === view.segment?.id));
	const count = $derived(view.deck.segments.length);
	// 손가락으로 누르는 자리만 넓히고 머리줄의 높이는 그대로 둔다
	const touch = '[@media(hover:none)]:size-11 [@media(hover:none)]:-my-2.5';

	function turn(step: 1 | -1) {
		if (!stepSegment({ view: actions.current(), actions }, step)) return;
		const now = actions.current();
		speech = (now.segment && segmentName(now, now.segment.id)) ?? '';
		// WebKit은 누른 단추에 초점을 두지 않는다. 끝에 닿아 그 단추가 꺼지면 돌아가는 단추가 받는다.
		void tick().then(() => {
			const [pressed, other] = step < 0 ? [back, onward] : [onward, back];
			(pressed?.disabled ? other : pressed)?.focus({ preventScroll: true });
		});
	}
</script>

<div class="turns mr-auto flex items-center gap-1">
	<div class="flex">
		<!-- design-lint: arrow-only — 앞 구간으로 가는 단추 -->
		<Button bind:ref={back} variant="ghost" size="icon-sm" class={touch} aria-label="이전 구간" title="이전 구간 (PageUp)"
			disabled={disabled || index <= 0} onclick={() => turn(-1)}><ChevronLeft class="size-3.5" aria-hidden="true" /></Button>
		<!-- design-lint: arrow-only — 다음 구간으로 가는 단추 -->
		<Button bind:ref={onward} variant="ghost" size="icon-sm" class={touch} aria-label="다음 구간" title="다음 구간 (PageDown)"
			disabled={disabled || index >= count - 1} onclick={() => turn(1)}><ChevronRight class="size-3.5" aria-hidden="true" /></Button>
	</div>
	<span class="count text-2xs whitespace-nowrap tabular-nums text-muted-foreground"><span class="word">구간</span> {index + 1} / {count}</span>
	<p class="sr-only" role="status">{speech}</p>
</div>

<style>
	/* 영역을 고르는 동안의 넓은 단추들과도 한 줄에 들도록 글을 줄이고, 더 좁으면 번호까지 접는다. 폭은 무대의 것이다. */
	@container (max-width: 23.5rem) { .word { display: none; } }
	@container (max-width: 21.75rem) { .count { display: none; } }
</style>
