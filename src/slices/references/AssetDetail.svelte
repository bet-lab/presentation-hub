<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { usageFor } from './usage.client.ts';
	import { kinds, type Asset, type AssetCatalog } from './asset-screen.client.ts';
	import AssetPicture from './AssetPicture.svelte';

	let { requests, asset, catalog, library, decks, writable, close }: {
		asset: Asset; catalog: AssetCatalog; library: string; decks: string; writable: boolean; close: () => void;
		requests: import('svelte').Snippet<[{ item: string }, boolean]>;
	} = $props();
	const source = $derived(catalog.items.find((item) => item.id === asset.from));
	const usage = $derived(usageFor(catalog, { item: asset.id }));
	const used = $derived(catalog.usage?.find(({ item }) => item === asset.id)?.decks);
	const options = $derived(catalog.links?.decks ?? []);
	const media = $derived(asset.detail && ['image', 'video', 'svg'].includes(asset.detail.kind));
	let deck = $state('');
	const chosen = $derived(options.find(({ id }) => id === deck)?.id ?? (!deck ? options[0]?.id : undefined));
</script>

<section aria-labelledby="asset-title" class="min-w-0 space-y-3 border border-border bg-background p-4">
	<div class="flex items-start justify-between gap-2">
		<div class="space-y-1">
			<p class="text-muted-foreground">{asset.detail ? kinds[asset.detail.kind] : '애셋'} · {asset.id}</p>
			<h2 class="text-base font-semibold" id="asset-title">{asset.title}</h2>
		</div>
		<Button variant="ghost" onclick={close}>닫기</Button>
	</div>
	<AssetPicture {asset} large />
	{#if asset.detail && Array.isArray(asset.detail.value)}
		<p class="font-mono">{asset.detail.value.join(' · ')}</p>
	{/if}
	{#if media}
		<div class="space-y-2">
			<div class="flex items-center gap-2">
				<label for="asset-deck" class="shrink-0 font-medium">덱</label>
				<select id="asset-deck" class="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 focus-visible:ring-2 focus-visible:ring-ring"
					value={chosen ?? ''} onchange={(event) => deck = event.currentTarget.value} disabled={!writable || !options.length}>
					{#if !chosen}<option value="">덱을 선택하세요</option>{/if}
					{#each options as entry (entry.id)}<option value={entry.id}>{entry.id}</option>{/each}
				</select>
				<Button disabled={!chosen || !writable}
					href={chosen && writable ? decks + '/' + encodeURIComponent(chosen) + '/edit?asset=' + encodeURIComponent(asset.id) : undefined}>덱에 쓰기</Button>
			</div>
			{#if !catalog.links}<p role="status">덱 목록을 불러오지 못했습니다.</p>
			{:else if !options.length}<p>아직 덱이 없습니다. <Button variant="link" href={decks}>덱 목록</Button></p>
			{:else if writable}<p class="text-muted-foreground">편집기에서 {asset.detail?.kind === 'video' ? '영상' : '그림'} 칸의 ‘애셋 선택’을 누르세요.</p>{/if}
		</div>
	{/if}
	{@render requests({ item: asset.id }, writable)}
	<div class="space-y-1 border-t border-border pt-3">
		<h3 class="text-sm font-semibold">출처와 이용 조건</h3>
		<Button variant="link" class="h-auto max-w-full justify-start px-0 text-left whitespace-normal underline" href={library + '?item=' + asset.from}>
			{source?.title ?? asset.from}
		</Button>
		<p>{asset.rights.note}{asset.rights.license ? ' · ' + asset.rights.license : ''}</p>
		<p class="text-muted-foreground">{asset.collected.how} · {asset.collected.at.slice(0, 10)}</p>
		{#if asset.url}<a class="underline underline-offset-4" target="_blank" rel="external noopener noreferrer" href={asset.url}>{asset.url}</a>{/if}
	</div>
	<div class="space-y-1 border-t border-border pt-3">
		<h3 class="text-sm font-semibold">쓰인 곳</h3>
		{#if media}
			{#if !used}<p role="status">매체 사용처를 확인하지 못했습니다.</p>
			{:else}<p>같은 매체를 쓴 덱 · {used.length ? used.join(', ') : '없음'}</p>{/if}
		{/if}
		{#if !usage}<p role="status">테마 사용처를 확인하지 못했습니다.</p>
		{:else}
			{#each usage.rows as row (row.id)}
				<p>테마 · {row.name} ({row.status})</p>
				<p class="text-muted-foreground">사용 덱 · {row.decks.join(', ') || '없음'}</p>
			{:else}
				<p class="text-muted-foreground">출처로 쓴 테마가 없습니다.</p>
			{/each}
			{#if usage.issues.length}<p>읽지 못한 테마가 있습니다.</p>{/if}
		{/if}
	</div>
	<Button variant="outline" href={library + '?item=' + asset.id}>참고에서 보기</Button>
</section>
