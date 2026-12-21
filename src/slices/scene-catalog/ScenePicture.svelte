<!-- 그림을 받지 못해도 장면 이름과 선택 단추, 고른 장면의 무대는 그대로 둔다. -->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';

	let { src }: { src: string | undefined } = $props();
	let outcome = $state<'drawing' | 'drawn' | 'failed'>('drawing');
</script>

<span class="flex aspect-video w-full max-w-32 flex-none items-center justify-center bg-canvas ring-1 ring-stage-line" data-picture={outcome}>
	{#if outcome === 'failed'}
		<span role="img" aria-label="미리보기를 그리지 못했습니다" class="text-destructive">
			<CircleAlertIcon class="size-4" aria-hidden="true" />
		</span>
	{:else if src}
		<img
			{src}
			alt=""
			loading="lazy"
			fetchpriority="low"
			class="block size-full object-contain"
			onload={() => (outcome = 'drawn')}
			onerror={() => (outcome = 'failed')}
		/>
	{/if}
</span>
