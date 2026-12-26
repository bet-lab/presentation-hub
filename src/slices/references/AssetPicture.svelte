<!-- 받는 중, 저장된 것이 없음, 받지 못함을 서로 다른 표시와 글로 보인다. -->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import ClockIcon from '@lucide/svelte/icons/clock';
	import ImageOffIcon from '@lucide/svelte/icons/image-off';
	import { mediaUrl } from './pictures.client.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { Asset } from './asset-screen.client.ts';

	let { asset, large = false }: { asset: Asset; large?: boolean } = $props();
	const detail = $derived(asset.detail);
	const media = $derived(detail && (detail.kind === 'image' || detail.kind === 'svg' || detail.kind === 'video') ? mediaUrl(detail.value) : undefined);
	let outcome = $state<'loading' | 'loaded' | 'missing' | 'failed'>('loading');
	const loading = $derived(media !== undefined && outcome === 'loading');

	/** 그림과 영상 태그는 실패한 이유를 알려 주지 않는다. 파일이 없는 것과 받지 못한 것을 응답으로 가른다. */
	async function fail() {
		const response = media && await fetch(media, { method: 'HEAD' }).catch(() => null);
		outcome = response && response.status === 404 ? 'missing' : 'failed';
	}
</script>

<div class="relative flex aspect-video w-full items-center justify-center overflow-hidden bg-canvas" data-asset-picture={detail ? media ? outcome : 'loaded' : 'missing'}>
	{#if !detail || outcome === 'missing'}
		<div class="space-y-2 p-2 text-center text-muted-foreground">
			<ImageOffIcon class="mx-auto size-4" aria-hidden="true" />
			<p>{detail ? '저장된 파일이 없습니다.' : '저장된 값이 없습니다.'}</p>
			{#if detail && large}<Button variant="outline" onclick={() => outcome = 'loading'}>다시 확인</Button>{/if}
		</div>
	{:else if outcome === 'failed'}
		<div class="space-y-2 p-2 text-center">
			<CircleAlertIcon class="mx-auto size-4 text-destructive" aria-hidden="true" />
			<p>파일을 불러오지 못했습니다.</p>
			{#if large}<Button variant="outline" onclick={() => outcome = 'loading'}>다시 시도</Button>{/if}
		</div>
	{:else if detail.kind === 'image' || detail.kind === 'svg'}
		<img src={media} alt={asset.title} loading={large ? 'eager' : 'lazy'}
			class={['size-full object-contain', loading && 'opacity-0']} onload={() => outcome = 'loaded'} onerror={fail} />
	{:else if detail.kind === 'video'}
		<video class="size-full object-contain" muted playsinline controls={large} preload="metadata"
			aria-label={asset.title} src={media} onloadedmetadata={() => outcome = 'loaded'} onerror={fail}></video>
	{:else if detail.kind === 'palette'}
		{#each detail.value as color, i (i)}
			<span class="h-full flex-1" style:background-color={color} title={color}></span>
		{/each}
	{:else}
		<p class="line-clamp-3 px-3 text-center text-xl font-semibold">
			{Array.isArray(detail.value) ? detail.value.join(' · ') : detail.value}
		</p>
	{/if}
	{#if loading}
		<span class="pointer-events-none absolute inset-0 grid place-items-center text-muted-foreground">
			<ClockIcon class="size-4" aria-hidden="true" /><span class="sr-only">불러오는 중</span>
		</span>
	{/if}
</div>
