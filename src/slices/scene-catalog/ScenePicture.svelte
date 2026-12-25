<!-- 그림을 받지 못해도 장면 이름과 선택 단추, 고른 장면의 무대는 그대로 둔다. 기다리는 칸, 그림이 없는 칸, 실패한 칸은 서로 다른 표시를 쓴다. -->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import ClockIcon from '@lucide/svelte/icons/clock';
	import ImageOffIcon from '@lucide/svelte/icons/image-off';
	import type { WatchPicture } from './scene-pictures.client.ts';

	let { src, none, descriptionId, watchPicture }: {
		src: string | undefined;
		/** 미리보기 값이 틀려 찍을 그림이 없는 장면. 그림을 청하지 않는다 */
		none: boolean;
		descriptionId: string;
		watchPicture: WatchPicture;
	} = $props();
	let outcome = $state<'drawing' | 'drawn' | 'failed'>('drawing');
	const notes = { drawing: '미리보기를 준비하고 있습니다.', drawn: '', failed: '미리보기를 만들지 못했습니다.', none: '미리보기 그림이 없습니다.' };
	const shown = $derived(none ? 'none' : outcome);
</script>

<span id={descriptionId} hidden>{notes[shown]}</span>
<!-- 누르고 있는 사이에 누른 요소가 사라지면 브라우저가 클릭을 버린다. 그림이 바뀌어도 누른 대상은 늘 단추가 되게 한다. -->
<span class="pointer-events-none relative flex aspect-video w-full max-w-32 flex-none items-center justify-center bg-canvas text-muted-foreground ring-1 ring-stage-line" data-picture={shown}>
	{#if shown === 'none'}
		<ImageOffIcon class="size-4" aria-hidden="true" />
	{:else if shown === 'failed'}
		<CircleAlertIcon class="size-4 text-destructive" aria-hidden="true" />
	{:else}
		{#if shown === 'drawing'}<ClockIcon class="absolute size-4" aria-hidden="true" />{/if}
		{#if src}
			{@const url = src}
			<!-- 주소가 붙기 전의 그림 칸에는 브라우저가 테두리를 그린다. 다 받을 때까지 감춘다. -->
			<img
				{@attach shown === 'drawing' ? (image) => watchPicture(image, url) : undefined}
				alt=""
				loading="eager"
				fetchpriority="low"
				class={['block size-full object-contain', shown === 'drawing' && 'opacity-0']}
				onload={() => (outcome = 'drawn')}
				onerror={() => (outcome = 'failed')}
			/>
		{/if}
	{/if}
</span>
