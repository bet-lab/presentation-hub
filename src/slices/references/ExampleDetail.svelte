<!-- 예제 하나의 원본과 실제로 쓰인 결과를 나란히 보인다. 가져오기를 눌러야 내 자료가 바뀐다. -->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import AssetOrigin from './AssetOrigin.svelte';
	import AssetPicture from './AssetPicture.svelte';
	import { adoptExample, kinds, type Asset, type AssetCatalog } from './asset-screen.client.ts';
	import { placeExample } from './example.wire.ts';
	import { exampleResults } from './example-results.values.ts';
	import { usageFor } from './usage.client.ts';

	let { api, asset, examples, mine, writable, close, open, refresh }: {
		api: string; asset: Asset; examples: AssetCatalog; mine: AssetCatalog; writable: boolean;
		close: () => void; open: (id: string, added?: true) => void; refresh: () => Promise<void>;
	} = $props();
	const result = $derived(exampleResults[asset.id]);
	const themes = $derived(usageFor(examples, { item: asset.id })?.rows.filter(({ took }) => took.length) ?? []);
	const source = $derived(examples.items.find(({ id }) => id === asset.from));
	const placed = $derived(source ? placeExample(mine.items, asset, source) : 'new');
	const touch = '[@media(hover:none)]:min-h-11';
	const next = $derived(asset.detail?.kind === 'video'
		? '가져온 뒤 ‘영상 넣을 위치 고르기’로 편집기를 열고, 영상 칸의 ‘애셋 선택’을 누르세요.'
		: asset.detail?.kind === 'image' || asset.detail?.kind === 'svg'
			? '가져온 뒤 덱을 고르고 ‘그림 한 장 추가’를 누르세요.'
			: '가져온 뒤 테마에서 ‘이 테마 고쳐 줘’를 누르고, 이 값을 어디에 쓸지 적으세요.');
	let saving = $state(false);
	let issue = $state('');

	let left = false;
	onDestroy(() => { left = true; });

	async function adopt() {
		const { id } = asset;
		saving = true;
		issue = '';
		try {
			const problem = await adoptExample(api, id, AbortSignal.timeout(60_000));
			if (problem) issue = problem;
			else {
				await refresh();
				// 저장하는 동안 다른 화면으로 옮겼으면 거기에 둔다.
				if (!left) open(id, true);
			}
		} catch {
			issue = '저장 결과를 확인하지 못했습니다. 애셋 목록에서 확인하세요.';
		} finally { saving = false; }
	}
</script>

<section aria-labelledby="example-title" class="border border-border bg-background">
	<div class="flex items-start justify-between gap-2 border-b border-border p-3">
		<div class="min-w-0 space-y-1">
			<p class="text-muted-foreground">{asset.detail ? kinds[asset.detail.kind] : '애셋'} 예제</p>
			<h2 class="text-base font-semibold" id="example-title">{asset.title}</h2>
		</div>
		<Button variant="ghost" class="[@media(hover:none)]:h-11" onclick={close}>닫기</Button>
	</div>
	<div class="grid items-start gap-5 p-3 lg:grid-cols-2">
		<div class="min-w-0 space-y-3">
			<h3 class="text-sm font-semibold">애셋</h3>
			<AssetPicture {asset} large />
			{#if asset.detail && Array.isArray(asset.detail.value)}<p class="font-mono">{asset.detail.value.join(' · ')}</p>{/if}
			<AssetOrigin {asset} source={source && { title: source.title }} />
		</div>
		<div class="min-w-0 space-y-3">
			<h3 class="text-sm font-semibold">쓰인 결과</h3>
			{#if result}
				<figure class="space-y-2">
					<img src={result.src} alt={result.alt} width="960" height="540" class="h-auto w-full border border-border" />
					<figcaption class="text-muted-foreground">{result.line}</figcaption>
				</figure>
			{/if}
			{#each themes as theme (theme.id)}
				{#each theme.took as took (took)}<p><span class="font-semibold">테마 「{theme.name}」</span> · {took}</p>{/each}
			{/each}
			<div class="space-y-2 border-t border-border pt-3">
				{#if placed === 'kept'}
					<p>내 애셋에 있습니다.</p>
					<Button class={touch} onclick={() => open(asset.id)}>내 애셋에서 보기</Button>
				{:else if placed !== 'new'}
					<p>같은 이름({placed.id})을 쓰는 다른 {placed.kind === 'asset' ? '애셋이' : '참고가'} 내 자료에 있어 가져올 수 없습니다. 내 자료의 제목은 「{placed.title}」입니다.</p>
				{:else}
					<p>{next}</p>
					<Button class={touch} disabled={!writable || saving} onclick={adopt}>{saving ? '가져오는 중' : '내 애셋으로 가져오기'}</Button>
					<p class="text-muted-foreground">{writable ? '원본 참고도 출처와 이용 조건까지 함께 저장합니다.' : '읽기 전용이라 지금은 가져올 수 없습니다.'}</p>
				{/if}
				{#if issue}<p role="alert">{issue}</p>{/if}
			</div>
		</div>
	</div>
</section>
