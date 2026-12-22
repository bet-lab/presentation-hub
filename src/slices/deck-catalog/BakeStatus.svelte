<script lang="ts">
	import type { DeckBakeJson } from './list.wire.ts';

	let { id, name, bake }: { id: string; name: string; bake: DeckBakeJson } = $props();

	const labels = {
		checking: '검사 중',
		ready: '발표 가능',
		failed: '검사 실패',
		placeholder: '자리 표시가 남아 있습니다',
		empty: '구간이 없습니다'
	} satisfies Record<DeckBakeJson['state'], string>;
</script>

<div role="status" aria-label="{name} 발표 상태" aria-atomic="true" data-bake={bake.state}>
	<div id="bake-{id}" class="flex min-w-0 flex-wrap items-baseline gap-x-2 text-2xs text-muted-foreground">
		<span class="font-semibold" class:text-foreground={bake.state === 'ready'} class:text-destructive={bake.state === 'failed'}>
			{labels[bake.state]}
		</span>
		{#if bake.different.length > 0}
			<span class="min-w-0 wrap-anywhere">다른 자리 {bake.different.join(', ')}번</span>
		{/if}
		{#if bake.unchecked?.length}
			<span class="min-w-0 wrap-anywhere">확인하지 못한 자리 {bake.unchecked.join(', ')}번</span>
		{/if}
	</div>
</div>
