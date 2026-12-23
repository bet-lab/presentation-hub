<!-- 캔버스는 별도 출처의 문서로만 연다. 조각과 복사는 검사된 항목의 목록을 쓴다. -->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { page as route } from '$app/state';
	import { choices, original } from './asset-screen.client.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import LibraryPicture from './LibraryPicture.svelte';
	import Recording from './Recording.svelte';
	import DeckReadings from './DeckReadings.svelte';
	import { itemPieces, type LibraryItemJson } from './item.wire.ts';
	import { capture, mediaUrl, pageNumber, recording, sceneImage, type SceneSource } from './pictures.client.ts';
	import { label } from './readings.client.ts';

	let { requests, item, piece, sheetNumber, choose, copy, source, api, canvasVersion, writable }: {
		requests?: import('svelte').Snippet<[{ item: string; piece?: string }, boolean]>;
		item: LibraryItemJson; piece?: string; sheetNumber: string | null; choose: (value: string, page?: number) => void;
		copy: (target: { item: string; piece?: string }) => void; source: SceneSource; api: string; canvasVersion: string | number; writable?: boolean;
	} = $props();
	const deck = $derived(item.kind === 'deck' ? item.detail : undefined);
	const page = $derived(pageNumber(item, piece, sheetNumber));
	const sheet = $derived(deck?.pages[page - 1]);
	const targets = $derived(itemPieces(item));
	const pieces = $derived(targets.filter((name) => item.kind !== 'deck' || !name.startsWith('page-')));
	const selected = $derived(piece && pieces.includes(piece) ? piece : pieces[0]);
	let overlay = $state(false);
	let captureIndex = $state(0);
	const images = $derived(item.kind === 'site' || item.kind === 'effect' ? item.detail?.captures ?? [] : []);
	const video = $derived(recording(item));
	let still = $state(false);
	const picture = $derived(mediaUrl(sheet?.image ?? images[captureIndex]) ?? capture(item, piece));
	// 타일이 장면에서 왔더라도 쪽과 여러 캡처 중에서 고른 그림을 썸네일로 가리지 않는다.
	const scene = $derived(sheet || images.length > 1 ? undefined : sceneImage(item, source));
	const overlayUrl = $derived(overlay ? mediaUrl(sheet?.overlay) : undefined);
	const assets = $derived(route.params.name
		? resolve('/(hub)/w/[name]/assets', { name: route.params.name }) : resolve('/(hub)/(live)/assets'));
	const selection = $derived(deck ? '&kind=page&page=' + page : video && !still ? '&kind=clip' :
		images.length ? '&kind=crop&capture=' + captureIndex : '');
</script>

<section class="min-w-0 space-y-3" aria-label="크게 보기">
	{#if item.kind === 'taste' && item.detail}
		<!-- 두 파일의 판이 없는 이전 목록에서만 갱신 차례를 쓴다. -->
		{#key canvasVersion}
			<iframe sandbox="allow-scripts" title={item.title} class="aspect-video w-full border border-border bg-canvas"
				src={`${api}/taste/${item.id.slice('taste-'.length)}/index.html`}></iframe>
		{/key}
	{:else if video && !still}
		{#key video}<Recording src={video} poster={scene ?? picture} title={item.title} />{/key}
	{:else}
		<LibraryPicture src={overlayUrl ?? (still ? undefined : scene)} fallback={overlayUrl ? undefined : picture}
			alt={sheet ? `${item.title} ${page}쪽${overlayUrl ? ' 확인 그림' : ''}` : item.title} contain />
	{/if}
	{#if video && images.length}
		<Button variant="outline" aria-pressed={still} onclick={() => still = !still}>{still ? '영상 보기' : '캡처 보기'}</Button>
	{/if}
	{#if (!video || still) && images.length > 1}
		<div class="flex flex-wrap gap-1" role="group" aria-label="캡처 선택">
			{#each images as ref, index (index + ref)}
				<Button size="sm" variant={captureIndex === index ? 'secondary' : 'ghost'}
					aria-pressed={captureIndex === index} onclick={() => captureIndex = index}>캡처 {index + 1}</Button>
			{/each}
		</div>
	{/if}
	{#if deck}
		<DeckReadings {deck} {page} {choose} {overlay} toggle={() => overlay = !overlay} />
	{:else if item.kind === 'effect' || item.kind === 'site'}
		{#if item.kind === 'effect'}
			{#if item.detail?.action}<p>{item.detail.action}</p>{/if}
			{#if item.detail?.use}<p>{item.detail.use}</p>{/if}
		{/if}
		{#if item.detail?.fonts?.length}<p>{item.detail.fonts.join(' · ')}</p>{/if}
		{#if item.detail?.colors?.length}<p>{item.detail.colors.join(' · ')}</p>{/if}
	{:else if item.kind === 'asset' && item.detail}
		{#if Array.isArray(item.detail.value)}<p>{item.detail.value.join(' · ')}</p>
		{:else if item.detail.kind === 'font'}<p>{item.detail.value}</p>{/if}
	{/if}
	<div class="flex flex-wrap items-center gap-2">
		{#if writable !== undefined && item.kind === 'asset'}
			<Button variant="outline" href={assets + '?item=' + item.id}>애셋에서 보기</Button>
		{:else if writable !== undefined && original(item) && choices(item).available.length}
			<Button data-extract disabled={!writable} href={writable ? assets + '?from=' + item.id + selection : undefined}>애셋 뽑기</Button>
		{/if}
		<Button variant="outline" onclick={() => copy({ item: item.id })}>항목 참조 복사</Button>
		{#if sheet}
			<Button variant="outline" onclick={() => copy({ item: item.id, piece: 'page-' + page })}>쪽 참조 복사</Button>
		{/if}
		{#if pieces.length}
			<label class="flex min-w-0 items-center gap-2 text-muted-foreground">조각
				<select class="h-7 min-w-0 rounded-md border border-input bg-background px-2 text-foreground focus-visible:ring-2 focus-visible:ring-ring"
					aria-label="조각" value={selected} onchange={(event) => choose(event.currentTarget.value, deck && page > 1 ? page : undefined)}>
					{#each pieces as option (option)}
						<option value={option}>{item.kind === 'deck' ? label(option) : option}</option>
					{/each}
				</select>
			</label>
			<Button variant="outline" onclick={() => copy({ item: item.id, piece: selected })}>조각 참조 복사</Button>
		{/if}
	</div>
	{#if requests}
		{#if targets.length}
			<label class="flex min-w-0 items-center gap-2">요청 대상
				<select aria-label="요청 대상" class="h-7 min-w-0 max-w-full rounded-md border border-input bg-background px-2 focus-visible:ring-2 focus-visible:ring-ring"
					value={piece ?? ''} onchange={(event) => choose(event.currentTarget.value, deck && page > 1 ? page : undefined)}>
					<option value="">항목 전체</option>
					{#each targets as id (id)}
						<option value={id}>{item.kind !== 'deck' ? id : id.startsWith('page-') ? id.slice(5) + '쪽' : label(id)}</option>
					{/each}
				</select>
			</label>
		{/if}
		{#if piece === undefined || targets.includes(piece)}
			{@render requests(piece ? { item: item.id, piece } : { item: item.id }, !!writable)}
		{:else}
			<p role="alert">이 조각을 찾을 수 없습니다.</p>
		{/if}
	{/if}
	<details>
		<summary class="cursor-pointer font-medium">출처와 이용 조건</summary>
		<div class="space-y-1 py-1 text-muted-foreground">
			{#if item.url}<a class="underline" href={item.url} target="_blank" rel="external noopener noreferrer">{item.url}</a>{/if}
			{#if deck?.maker}<p>{deck.maker}</p>{/if}
			{#if 'from' in item}<p>원본 · {item.from}</p>{/if}
			<p>{item.collected.at.slice(0, 10)} · {item.collected.how}</p>
			<p>{item.rights.note} {item.rights.license ?? ''}</p>
			{#if item.notes}<p>수집 노트 · {item.notes}</p>{/if}
		</div>
	</details>
</section>
