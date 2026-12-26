<!-- 타일 단추의 안쪽. 캔버스나 영상처럼 멈춘 그림이 없으면 그 자리에 제목과 출처를 적는다. -->
<script lang="ts">
	import AssetPicture from './AssetPicture.svelte';
	import LibraryPicture from './LibraryPicture.svelte';
	import { kinds } from './filters.client.ts';
	import { capture, origin, sceneImage, tilePiece, type SceneSource } from './pictures.client.ts';
	import { verdict, type marking } from './browser.client.ts';
	import type { LibraryItemJson } from './item.wire.ts';

	let { item, piece, note, found, source, mark, unsaved }: {
		item: LibraryItemJson; piece?: string; found?: number;
		/** 묶음에 넣은 까닭. 같은 항목의 여러 쪽을 가르는 말이라 제목 자리에 적는다. */
		note?: string;
		source: SceneSource; mark: ReturnType<typeof marking>;
		/** 저장하지 않은 초안이 있을 때 그 상태. 저장된 판정과 모양을 달리한다. */
		unsaved?: string;
	} = $props();
	const scene = $derived(sceneImage(item, source));
	const picture = $derived(capture(item, piece));
	const asset = $derived(item.kind === 'asset' && item.detail && !scene && !picture ? item : undefined);
	const shown = $derived(!!(scene || picture || asset));
	const opinion = $derived(verdict(mark, unsaved));
	const place = $derived(found ? found + '쪽 본문에서 찾음' : piece ? tilePiece(item, piece) : '');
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
	{#if note}<span data-line="title" class="line-clamp-2 font-semibold">{note}</span>
	{:else if shown}<span data-line="title" class="font-semibold">{item.title}</span>{/if}
	{#if place || (note && shown)}
		<span data-line="source" class="flex min-w-0 text-muted-foreground">
			{#if note && shown}<span class="truncate">{item.title}</span>{/if}
			{#if place}<span class="shrink-0 whitespace-pre">{note && shown ? ' · ' : ''}{place}</span>{/if}
		</span>
	{/if}
	{#if unsaved}<span class="mt-0.5 justify-self-start rounded-sm border border-dashed border-foreground/60 px-1.5">{opinion}</span>
	{:else if opinion}<span class="text-muted-foreground">{opinion}</span>{/if}
</span>
