<!-- 그림을 받지 못해도 장면 이름과 선택 단추, 고른 장면의 무대는 그대로 둔다. -->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import type { WatchPicture } from './scene-pictures.client.ts';

	let { src, descriptionId, watchPicture }: { src: string | undefined; descriptionId: string; watchPicture: WatchPicture } = $props();
	let outcome = $state<'drawing' | 'drawn' | 'failed'>('drawing');
</script>

<span id={descriptionId} hidden>{outcome === 'failed' ? '미리보기를 만들지 못했습니다.' : ''}</span>
<!-- 누르고 있는 사이에 누른 요소가 사라지면 브라우저가 클릭을 버린다. 그림이 바뀌어도 누른 대상은 늘 단추가 되게 한다. -->
<span class="pointer-events-none flex aspect-video w-full max-w-32 flex-none items-center justify-center bg-canvas ring-1 ring-stage-line" data-picture={outcome}>
	{#if outcome === 'failed'}
		<span class="text-destructive">
			<CircleAlertIcon class="size-4" aria-hidden="true" />
		</span>
	{:else if src}
		{@const url = src}
		<img
			{@attach outcome === 'drawing' ? (image) => watchPicture(image, url) : undefined}
			alt=""
			loading="eager"
			fetchpriority="low"
			class="block size-full object-contain"
			onload={() => (outcome = 'drawn')}
			onerror={() => (outcome = 'failed')}
		/>
	{/if}
</span>
