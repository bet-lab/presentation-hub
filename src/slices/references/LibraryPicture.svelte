<!-- 실패한 장면 그림은 수집한 캡처로, 캡처 실패는 같은 크기의 자리 표시로 바꾼다. -->
<script lang="ts">
	let { src, fallback, alt, contain = false }: {
		src?: string; fallback?: string; alt: string; contain?: boolean;
	} = $props();
	let failed = $state<string>();
	const url = $derived(failed && failed === src ? fallback : src ?? fallback);
	let failedFallback = $state<string>();
</script>

<span class="flex aspect-video w-full items-center justify-center overflow-hidden bg-canvas">
	{#if url && failedFallback !== url}
		<img src={url} {alt} loading={contain ? 'eager' : 'lazy'} class={['size-full', contain ? 'object-contain' : 'object-cover']}
			onerror={() => { if (url === fallback) failedFallback = url; else failed = url; }} />
	{:else}
		<span class="px-2 text-muted-foreground">{src || fallback ? '그림을 불러오지 못했습니다.' : '그림 없음'}</span>
	{/if}
</span>
