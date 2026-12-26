<!--
	덱의 판정. 발표 직전에 놓치면 안 되는 실패와 자리 표시는 표시와 색을 달아 한 줄을 다 쓰고, 검사 중은 옆 글과 한 줄에 선다.
	카드에서는 다른 말이 없으면 발표할 수 있다는 뜻이라 「발표 가능」을 그리지 않고, 제목의 설명과 읽기 프로그램에만 남긴다.
-->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import LoaderCircleIcon from '@lucide/svelte/icons/loader-circle';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import type { ShownBake } from './list.wire.ts';

	let { id, name, bake, card = false }: { id: string; name: string; bake: ShownBake; card?: boolean } = $props();

	const looks = {
		checking: { label: '검사 중', tone: '', Icon: LoaderCircleIcon },
		ready: { label: '발표 가능', tone: '', Icon: null },
		failed: { label: '검사 실패', tone: 'text-destructive', Icon: CircleAlertIcon },
		placeholder: { label: '비워 둔 칸이 남아 있습니다', tone: 'text-warning', Icon: TriangleAlertIcon }
	} satisfies Record<ShownBake['state'], object>;
	const look = $derived(looks[bake.state]);
	const asks = $derived(bake.state === 'failed' || bake.state === 'placeholder');
</script>

<div role="status" aria-label="{name} 발표 상태" aria-atomic="true" data-bake={bake.state}
	class={[card && bake.state === 'ready' && 'sr-only', asks && 'basis-full']}>
	<div id="bake-{id}" class="flex min-w-0 flex-wrap items-baseline gap-x-2 text-2xs text-muted-foreground">
		<span class={['inline-flex items-baseline gap-1', look.tone, asks ? 'text-xs font-semibold' : 'font-medium']}>
			{#if look.Icon}<look.Icon class={['size-3.5 shrink-0 self-center', bake.state === 'checking' && 'animate-spin motion-reduce:animate-none']} aria-hidden="true" />{/if}
			{look.label}
		</span>
		{#if bake.different.length > 0}
			<span class="min-w-0 wrap-anywhere">다르게 그려진 화면 {bake.different.join(', ')}번</span>
		{/if}
		{#if bake.unchecked?.length}
			<span class="min-w-0 wrap-anywhere">확인하지 못한 화면 {bake.unchecked.join(', ')}번</span>
		{/if}
	</div>
</div>
