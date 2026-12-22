<script lang="ts">
	import { mediaUrl } from './pictures.client.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { Asset } from './asset-screen.client.ts';

	let { asset, large = false }: { asset: Asset; large?: boolean } = $props();
	const detail = $derived(asset.detail);
	let failed = $state(false);
</script>

<div class="flex aspect-video w-full items-center justify-center overflow-hidden bg-canvas">
	{#if failed || !detail}
		<div class="space-y-2 p-2 text-center">
			<p>{detail ? '매체를 불러오지 못했습니다.' : '저장된 값이 없습니다.'}</p>
			{#if detail && large}<Button variant="outline" onclick={() => failed = false}>다시 보기</Button>{/if}
		</div>
	{:else if detail.kind === 'image' || detail.kind === 'svg'}
		<img src={mediaUrl(detail.value)} alt={asset.title} loading={large ? 'eager' : 'lazy'}
			class="size-full object-contain" onerror={() => failed = true} />
	{:else if detail.kind === 'video'}
		<video class="size-full object-contain" muted playsinline controls={large} preload="metadata"
			aria-label={asset.title} src={mediaUrl(detail.value)} onerror={() => failed = true}></video>
	{:else if detail.kind === 'palette'}
		{#each detail.value as color, i (i)}
			<span class="h-full flex-1" style:background-color={color} title={color}></span>
		{/each}
	{:else}
		<p class="line-clamp-3 px-3 text-center text-xl font-semibold">
			{Array.isArray(detail.value) ? detail.value.join(' · ') : detail.value}
		</p>
	{/if}
</div>
