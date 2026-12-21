<!-- 그림 하나의 수명은 DeckGrid 에서 주소에 묶는다. 떠난 그림의 응답은 다음 그림의 상태를 바꿀 수 없다. -->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import { Skeleton } from '$hub-ui/ui/skeleton/index.ts';

	let { src, empty, visible }: { src: string; empty: boolean; visible: boolean } = $props();

	// 한 번 보인 그림은 스크롤로 가려져도 다시 청하지 않는다.
	let started = $state(false);
	let outcome = $state<'drawing' | 'drawn' | 'failed'>('drawing');
	$effect(() => {
		if (visible) started = true;
	});
</script>

<div class="relative aspect-video w-full overflow-hidden bg-canvas ring-1 ring-stage-line" data-picture={empty ? 'no-segments' : outcome}>
	{#if empty}
		<p class="absolute inset-0 flex items-center justify-center px-pane text-center text-2xs text-muted-foreground">구간이 없습니다</p>
	{:else if outcome === 'failed'}
		<div class="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-pane text-center text-destructive">
			<CircleAlertIcon class="size-4" aria-hidden="true" />
			<p class="font-medium">그리지 못했습니다</p>
		</div>
	{:else if started}
		{#if outcome === 'drawing'}
			<Skeleton class="absolute inset-0 rounded-none bg-muted-foreground/10" />
		{/if}
		<img
			{src}
			alt=""
			loading="lazy"
			class="pointer-events-none block size-full object-contain"
			onload={() => (outcome = 'drawn')}
			onerror={() => (outcome = 'failed')}
		/>
	{/if}
</div>
