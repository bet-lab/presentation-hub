<!-- 애셋 하나의 원본과 이용 조건, 쓰인 곳을 보이고 고른 덱의 편집기로 보낸다. -->
<script module lang="ts">
	/** 고른 덱. 다른 애셋을 열거나 편집기에서 돌아와도 다시 고르지 않는다 */
	let deck = $state('');
</script>

<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import { usageFor } from './usage.client.ts';
	import { decksWith, kinds, usedMedia, type Asset, type AssetCatalog } from './asset-screen.client.ts';
	import AssetOrigin from './AssetOrigin.svelte';
	import AssetPicture from './AssetPicture.svelte';
	import { capture, requestStill } from './pictures.client.ts';
	import RemoveMenu from './RemoveMenu.svelte';
	import { uploadedSource } from './removal.wire.ts';
	import TextLink from './TextLink.svelte';

	let { requests, asset, catalog, library, decks, themes, deckTitles, writable, blocked, close, api, leave }: {
		asset: Asset; catalog: AssetCatalog; library: string; decks: string; themes: string; deckTitles: ReadonlyMap<string, string>; writable: boolean; close: () => void;
		api: string; leave: () => Promise<void>; blocked: boolean;
		requests: import('svelte').Snippet<[{ item: string }, boolean | null, import('./pictures.client.ts').RequestStill | undefined]>;
	} = $props();
	/** 파일로 올린 애셋의 원본은 같은 그림이고 목록에도 없으므로 잇지 않는다. */
	const source = $derived(uploadedSource(catalog.items, asset) ? null : catalog.items.find((item) => item.id === asset.from));
	const usage = $derived(usageFor(catalog, { item: asset.id }));
	const used = $derived(decksWith(catalog, asset));
	const options = $derived(catalog.links?.decks ?? []);
	const media = $derived(asset.detail && ['image', 'video', 'svg'].includes(asset.detail.kind));
	/** 그림은 편집기가 「큰 그림」에 담아 넣는다. 그 장면은 영상을 받지 않으므로 영상은 편집기에서 칸을 골라 넣는다 */
	const video = $derived(asset.detail?.kind === 'video');
	/** 여럿이면 직접 고르게 한다. 하나뿐일 때만 그 덱이다 */
	const chosen = $derived((options.find(({ id }) => id === deck) ?? (options.length === 1 ? options[0] : undefined))?.id);
</script>

<!-- 손가락 화면에서는 덱끼리 누르는 자리(44px)가 겹치지 않게 띄운다. -->
{#snippet users(name: string, ids: readonly string[])}
	<div class="flex flex-wrap items-baseline gap-x-1"><span><span class="font-semibold">{name}</span> ·</span> <span class="flex min-w-0 flex-wrap items-baseline [@media(hover:none)]:gap-y-6.5"
		>{#each ids as id, i (id)}<span class={[i < ids.length - 1 && 'me-1 [@media(hover:none)]:me-5 [@media(hover:none)]:min-w-11']}><TextLink href={decks + '/' + encodeURIComponent(id) + '/edit'}>{deckTitles.get(id) ?? id}</TextLink>{i < ids.length - 1 ? ',' : ''}</span>{:else}<span class="text-muted-foreground">없음</span>{/each}</span></div>
{/snippet}

<!-- 옆에 붙은 상세가 창보다 길면 머리는 남기고 본문만 스크롤한다. -->
<section aria-labelledby="asset-title" class="flex min-w-0 flex-col border border-border bg-background lg:max-h-(--tallest)">
	<div class="flex items-start justify-between gap-2 border-b border-border p-3">
		<div class="min-w-0 space-y-1">
			<p class="text-muted-foreground">{asset.detail ? kinds[asset.detail.kind] : '애셋'}</p>
			<h2 class="text-base font-semibold" id="asset-title">{asset.title}</h2>
		</div>
		<div class="flex shrink-0">
			<RemoveMenu {api} catalog={{ ...catalog, writable, decks: usedMedia(catalog, deckTitles) }} target={{ item: asset.id }} kind="애셋" name={asset.title} {leave} />
			<Button variant="ghost" class="[@media(hover:none)]:h-11" onclick={close}>닫기</Button>
		</div>
	</div>
	<div class="space-y-3 p-3 lg:min-h-0 lg:overflow-y-auto">
		<AssetPicture {asset} large />
		{#if asset.detail && Array.isArray(asset.detail.value)}
			<p class="font-mono">{asset.detail.value.join(' · ')}</p>
		{/if}
		{#if media}
			<div class="space-y-2">
				<div class="flex items-center gap-2">
					<label for="asset-deck" class="shrink-0 font-medium">덱</label>
					<NativeSelect id="asset-deck" class="flex-1" value={chosen ?? ''}
						onchange={(event) => deck = event.currentTarget.value} disabled={!writable || !options.length}>
						{#if !chosen}<option value="">덱 선택</option>{/if}
						{#each options as entry (entry.id)}<option value={entry.id}>{deckTitles.get(entry.id) ?? entry.id}</option>{/each}
					</NativeSelect>
					<Button class="[@media(hover:none)]:min-h-11" disabled={!chosen || !writable}
						href={chosen && writable ? decks + '/' + encodeURIComponent(chosen) + (video ? '/edit?asset=' : '/edit?scene=full-image&asset=') + encodeURIComponent(asset.id) : undefined}>{video ? '영상 넣을 위치 고르기' : '그림 한 장 추가'}</Button>
				</div>
				{#if !catalog.links}<p role="status">덱 목록을 불러오지 못했습니다.</p>
				{:else if !options.length}<p>아직 덱이 없습니다. <Button variant="link" class="[@media(hover:none)]:min-h-11" href={decks}>덱 목록</Button></p>
				{:else if writable && video}<p class="text-muted-foreground">편집기에서 영상 칸의 ‘애셋 선택’을 누르세요.</p>{/if}
			</div>
		{:else if asset.detail}
			<div class="space-y-2">
				<p>테마에 쓰는 값입니다. 테마에서 ‘이 테마 고쳐 줘’를 누르고, 이 값을 어디에 쓸지 적으세요.</p>
				<Button variant="outline" class="[@media(hover:none)]:min-h-11" href={themes}>테마 보기</Button>
			</div>
		{/if}
		{@render requests({ item: asset.id }, blocked || catalog.held ? null : writable, requestStill(capture(asset), '애셋 · ' + asset.title))}
		<AssetOrigin {asset} source={source ? { title: source.title, href: library + '?item=' + source.id } : undefined} />
		<div class="border-t border-border pt-3 [@media(hover:none)]:pb-1">
			<h3 class="text-sm font-semibold">쓰인 곳</h3>
			<div class="mt-1 space-y-3 [@media(hover:none)]:space-y-8">
				{#if media || used.length}{@render users('같은 파일을 쓰는 덱', used)}{/if}
				{#if !usage}<p role="status">테마 사용처를 확인하지 못했습니다.</p>
				{:else}
					{#each usage.rows as row (row.id)}
						<div data-theme-use>
							<p><span class="font-semibold">테마</span> · <TextLink href={themes + '?theme=' + encodeURIComponent(row.id)}>{row.name}</TextLink> ({row.status})</p>
							<div class={['mt-1 space-y-1 ps-4', !row.took.length && row.decks.length && '[@media(hover:none)]:mt-6.5']}>
								{#each row.took as took (took)}<p>{took}</p>{/each}
								{@render users('이 테마를 쓰는 덱', row.decks)}
							</div>
						</div>
					{:else}
						<p class="text-muted-foreground">출처로 쓴 테마가 없습니다.</p>
					{/each}
					{#if usage.issues.length}<p>불러오지 못한 테마가 있습니다.</p>{/if}
				{/if}
			</div>
		</div>
		<Button variant="outline" class="[@media(hover:none)]:min-h-11" href={library + '?item=' + asset.id}>참고에서 보기</Button>
	</div>
</section>
