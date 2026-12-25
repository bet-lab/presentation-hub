<!-- 타일 단추의 안쪽. 그림이 없으면 그 자리에 제목과 출처를 적어 서로 구별한다. -->
<script lang="ts">
	import AssetPicture from './AssetPicture.svelte';
	import LibraryPicture from './LibraryPicture.svelte';
	import { kinds } from './filters.client.ts';
	import { capture, origin, sceneImage, tilePiece, type SceneSource } from './pictures.client.ts';
	import type { marking } from './browser.client.ts';
	import type { LibraryItemJson } from './item.wire.ts';

	let { item, piece, found, source, mark }: {
		item: LibraryItemJson; piece?: string; found?: number; source: SceneSource; mark: ReturnType<typeof marking>;
	} = $props();
	const scene = $derived(sceneImage(item, source));
	const picture = $derived(capture(item, piece));
	const asset = $derived(item.kind === 'asset' && item.detail && !scene && !picture ? item : undefined);
	const shown = $derived(!!(scene || picture || asset));
	const opinion = $derived([mark.like === null ? '' : mark.like ? '좋아요' : '싫어요', mark.favorite ? '즐겨찾기' : ''].filter(Boolean).join(' · '));
</script>

{#if asset}
	<AssetPicture {asset} />
{:else if shown}
	<LibraryPicture src={scene} fallback={picture} alt="" />
{:else}
	<span class="flex aspect-video w-full flex-col justify-between gap-1 overflow-hidden bg-canvas px-3 py-2">
		<span class="line-clamp-3 font-semibold">{item.title}</span>
		<span class="shrink-0 truncate text-2xs text-muted-foreground">{origin(item)}</span>
	</span>
{/if}
<span class="grid w-full min-w-0 gap-0.5 px-3 py-2">
	<span class="text-muted-foreground">{[kinds[item.kind], item.tags[0]].filter(Boolean).join(' · ')}</span>
	{#if shown}<span class="font-semibold">{item.title}</span>{/if}
	{#if found}<span class="text-muted-foreground">{found}쪽 본문에서 찾음</span>
	{:else if piece}<span class="text-muted-foreground">{tilePiece(item, piece)}</span>{/if}
	{#if opinion}<span class="text-muted-foreground">{opinion}</span>{/if}
</span>
