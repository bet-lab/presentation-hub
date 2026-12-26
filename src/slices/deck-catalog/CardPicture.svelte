<!-- 덱마다 처음 보일 때 그림을 청한다. 이미 그린 그림은 덱의 입력이 같으면 새 세대에서도 그대로 둔다. -->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import { Skeleton } from '$hub-ui/ui/skeleton/index.ts';

	let { url, generation, empty, visible, small = false }: {
		url: (turn: number) => string;
		generation: string | null | undefined;
		empty: boolean;
		visible: boolean;
		/** 글이 들어갈 폭이 없는 작은 그림. 까닭은 읽기 프로그램에만 남긴다 */
		small?: boolean;
	} = $props();

	const source = $derived(url(0));
	let turn = 0;
	let request = $state.raw<{ source: string; generation: string | null | undefined; src: string } | null>(null);
	let outcome = $state<'drawing' | 'drawn' | 'failed'>('drawing');

	// 서버는 촬영 도중 무관한 장면만 바뀌어도 세대가 다르면 409를 보낸다. 미완료·실패 그림은
	// 새 세대에서 한 번만 다시 청한다. 같은 세대의 오류나 재접속은 재시도 조건이 아니다.
	$effect(() => {
		if (!empty && request?.source === source && (outcome === 'drawn' || request.generation === generation)) return;
		// 가려진 카드도 낡은 요청은 걷되 다시 보일 때까지 새로 청하지 않는다.
		request = visible && !empty ? { source, generation, src: url(turn++) } : null;
		outcome = 'drawing';
	});
</script>

<div class="relative aspect-video w-full overflow-hidden bg-canvas ring-1 ring-stage-line" data-picture={empty ? 'no-segments' : outcome}>
	{#if empty}
		<p class="absolute inset-0 flex items-center justify-center px-pane text-center text-2xs text-muted-foreground" class:sr-only={small}>슬라이드가 없습니다</p>
	{:else if outcome === 'failed'}
		<div class="absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-pane text-center text-destructive">
			<CircleAlertIcon class="size-4" aria-hidden="true" />
			<p class={small ? 'sr-only' : 'font-medium'}>미리보기를 만들지 못했습니다.</p>
		</div>
	{:else if request}
		{#if outcome === 'drawing'}
			<Skeleton class="absolute inset-0 rounded-none bg-muted-foreground/10" />
		{/if}
		{#key request}
			<img
				src={request.src}
				alt=""
				loading="lazy"
				class="pointer-events-none block size-full object-contain"
				onload={(event) => { if (event.currentTarget.isConnected) outcome = 'drawn'; }}
				onerror={(event) => { if (event.currentTarget.isConnected) outcome = 'failed'; }}
			/>
		{/key}
	{/if}
</div>
