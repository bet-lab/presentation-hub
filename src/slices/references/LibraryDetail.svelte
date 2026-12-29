<!-- 캔버스는 별도 출처의 문서로만 연다. 조각과 복사는 검사된 항목의 목록을 쓴다. -->
<script lang="ts">
	import { untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import { page as route } from '$app/state';
	import Maximize2Icon from '@lucide/svelte/icons/maximize-2';
	import { choices, original } from './asset-screen.client.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import AssetPicture from './AssetPicture.svelte';
	import LibraryPicture from './LibraryPicture.svelte';
	import PictureViewer from './PictureViewer.svelte';
	import Recording from './Recording.svelte';
	import Swatches from './Swatches.svelte';
	import DeckReadings from './DeckReadings.svelte';
	import { itemPieces, type LibraryItemJson } from './item.wire.ts';
	import { capture, mediaUrl, missingPicture, pageNumber, recording, requestStill, sceneImage, type SceneSource } from './pictures.client.ts';
	import { pieceName } from './readings.client.ts';
	import { kinds } from './filters.client.ts';

	let { requests, requestBlocked, item, piece, sheetNumber, initialCapture, choose, copy, source, api, canvasVersion, writable }: {
		requestBlocked?: boolean;
		requests?: import('svelte').Snippet<[{ item: string; piece?: string }, boolean | null, import('./pictures.client.ts').RequestStill | undefined]>;
		item: LibraryItemJson; piece?: string; initialCapture?: string | null; sheetNumber: string | null; choose: (value: string, page?: number) => void;
		copy: (target: { item: string; piece?: string }) => void; source: SceneSource; api: string; canvasVersion: string | number; writable?: boolean;
	} = $props();
	const deck = $derived(item.kind === 'deck' ? item.detail : undefined);
	const page = $derived(pageNumber(item, piece, sheetNumber));
	const sheet = $derived(deck?.pages[page - 1]);
	const targets = $derived(itemPieces(item));
	/** 쪽을 먼저 두고, 덱에서 잰 값은 실제로 잰 것만 내놓는다. 주소가 가리킨 값은 재지 않았어도 고른 채 둔다. */
	const pieces = $derived(!deck ? targets : [
		...targets.filter((name) => name.startsWith('page-')),
		...targets.filter((name) => !name.startsWith('page-') && (name === piece || Object.hasOwn(deck.measurements ?? {}, name)))
	]);
	const aim = $derived(piece ? { item: item.id, piece } : { item: item.id });
	let overlay = $state(false);
	const images = $derived(item.kind === 'site' || item.kind === 'effect' ? item.detail?.captures ?? [] : []);
	let captureIndex = $state(untrack(() => images[Number(initialCapture)] ? Number(initialCapture) : 0));
	const video = $derived(recording(item));
	let still = $state(untrack(() => initialCapture != null && !!images[captureIndex]));
	const picture = $derived(mediaUrl(sheet?.image ?? images[captureIndex]) ?? capture(item, piece));
	// 타일이 장면에서 왔더라도 쪽과 여러 캡처 중에서 고른 그림을 썸네일로 가리지 않는다.
	const scene = $derived(sheet || images.length > 1 ? undefined : sceneImage(item, source));
	const overlayUrl = $derived(overlay ? mediaUrl(sheet?.overlay) : undefined);
	/** PDF는 측정 표시를 켜더라도 같은 원본 쪽에 남긴다. 여러 캡처는 번호와 내용 해시를 함께 기억한다. */
	const section = $derived(piece && !(sheet && piece.startsWith('page-')) ? ' · ' + pieceName(item.kind, piece) : '');
	const marking = $derived(requestStill(
		sheet || still || video || item.kind === 'taste' ? picture : scene ?? picture,
		kinds[item.kind] + ' · ' + item.title + (sheet ? ' ' + page + '쪽' : images.length ? ' 캡처 ' + (captureIndex + 1) : '') + section,
		sheet ? 'page:' + page + ':' : images.length ? 'capture:' + captureIndex + ':' : ''
	));
	/** 창 가득 볼 그림. 덱은 모든 쪽, 캡처가 여럿이면 모든 캡처를 넘겨 본다. */
	const views = $derived(deck ? deck.pages.map((entry, i) => ({ src: (i === page - 1 && overlayUrl) || mediaUrl(entry.image), name: `${item.title} ${i + 1}쪽` })) :
		images.length > 1 ? images.map((ref, i) => ({ src: mediaUrl(ref), name: `${item.title} 캡처 ${i + 1}` })) :
			[scene ?? picture].flatMap((src) => src ? [{ src, name: item.title }] : []));
	let viewing = $state(false);
	let opener = $state<HTMLButtonElement>();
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
	{:else if item.kind === 'asset' && item.detail && !picture}
		<AssetPicture asset={item} large />
	{:else if !scene && !picture}
		<div class="space-y-3 border border-border bg-canvas p-4">
			<p>{missingPicture(item)}</p>
			{#if item.url}<Button variant="outline" href={item.url} target="_blank" rel="external noopener noreferrer">원본 열기<span class="sr-only"> (새 탭)</span></Button>{/if}
		</div>
	{:else}
		<div class="relative">
			<LibraryPicture src={overlayUrl ?? (still ? undefined : scene)} fallback={overlayUrl ? undefined : picture}
				alt={sheet ? `${item.title} ${page}쪽${overlayUrl ? ' 측정 위치 표시' : ''}` : item.title} contain />
			{#if views.length}
				<button type="button" bind:this={opener} aria-label="화면 가득 보기" title="화면 가득 보기" aria-haspopup="dialog" onclick={() => viewing = true}
					class="absolute inset-0 flex cursor-zoom-in items-end justify-end p-2 focus-visible:outline-2 focus-visible:outline-ring">
					<span class="grid size-7 place-items-center rounded-md border border-border bg-background"><Maximize2Icon class="size-3.5" /></span>
				</button>
			{/if}
		</div>
		<PictureViewer bind:open={viewing} title={item.title} pictures={views} index={deck ? page - 1 : images.length > 1 ? captureIndex : 0}
			choose={(index) => { if (deck) choose('page-' + (index + 1)); else captureIndex = index; }} restore={() => opener?.focus()} />
	{/if}
	{#if video && images.length}
		<ToggleButton pressed={still} onclick={() => still = !still}>캡처 보기</ToggleButton>
	{/if}
	{#if (!video || still) && images.length > 1}
		<div class="flex flex-wrap gap-1" role="group" aria-label="캡처 선택">
			{#each images as ref, index (index + ref)}
				<ToggleButton size="sm" variant="ghost" pressed={captureIndex === index}
					onclick={() => captureIndex = index}>캡처 {index + 1}</ToggleButton>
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
		{#if item.detail?.colors?.length}<Swatches colors={item.detail.colors.map((color) => ({ color }))} />{/if}
	{:else if item.kind === 'asset' && item.detail}
		{#if Array.isArray(item.detail.value)}<p>{item.detail.value.join(' · ')}</p>
		{:else if item.detail.kind === 'font'}<p>{item.detail.value}</p>{/if}
	{/if}
	<div class="flex flex-wrap items-center gap-2">
		<!-- 여기서 고른 대상을 참조 복사와 아래 요청이 함께 쓴다. -->
		{#if pieces.length}
			<label class="flex min-w-0 items-center gap-2 text-muted-foreground">대상
				<NativeSelect aria-label="대상" value={piece ?? ''} onchange={(event) => choose(event.currentTarget.value, deck && page > 1 ? page : undefined)}>
					<option value="">{pieceName(item.kind)}</option>
					{#each pieces as id (id)}
						<option value={id}>{pieceName(item.kind, id)}</option>
					{/each}
				</NativeSelect>
			</label>
		{/if}
		<Button variant="outline" class="[@media(hover:none)]:min-h-11" onclick={() => copy(aim)}>에이전트용 주소 복사</Button>
		{#if writable !== undefined && item.kind === 'asset'}
			<Button variant="outline" class="[@media(hover:none)]:min-h-11" href={assets + '?item=' + item.id}>애셋에서 보기</Button>
		{:else if writable !== undefined && original(item) && choices(item).available.length}
			<Button variant="outline" class="[@media(hover:none)]:min-h-11" data-extract disabled={!writable} href={writable ? assets + '?from=' + item.id + selection : undefined}>애셋으로 저장</Button>
		{/if}
	</div>
	{#if requests}
		{#if piece === undefined || targets.includes(piece)}
			{@render requests(aim, requestBlocked ? null : !!writable, marking)}
		{:else}
			<p role="alert">이 그림을 찾을 수 없습니다.</p>
		{/if}
	{/if}
	<details>
		<summary class="cursor-pointer font-medium [@media(hover:none)]:py-3">출처와 이용 조건</summary>
		<div class="space-y-1 py-1 text-muted-foreground">
			{#if item.url}<a class="underline [@media(hover:none)]:inline-block [@media(hover:none)]:py-3" href={item.url} target="_blank" rel="external noopener noreferrer">{item.url}</a>{/if}
			{#if deck?.maker}<p>{deck.maker}</p>{/if}
			{#if 'from' in item}<p>원본 · {item.from}</p>{/if}
			<p>{item.collected.at.slice(0, 10)} · {item.collected.how}</p>
			<p>{item.rights.note} {item.rights.license ?? ''}</p>
			{#if item.notes}<p>수집 노트 · {item.notes}</p>{/if}
		</div>
	</details>
</section>
