<!-- 참고와 애셋, 덱에 바로 넣기의 쓰임을 가르고 허브가 함께 싣는 예제를 보인다. 예제는 내 목록에 섞지 않는다. -->
<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import LoadFailure from '$hub-ui/parts/LoadFailure.svelte';
	import AssetPicture from './AssetPicture.svelte';
	import { kinds, type AssetCatalog } from './asset-screen.client.ts';
	import { exampleResults } from './example-results.values.ts';

	let { examples, failure, retry, library, decks, open }: {
		examples: AssetCatalog | undefined; failure: string; retry: () => Promise<unknown>; library: string; decks: string; open: (id: string) => void;
	} = $props();
	const places = $derived([
		{ name: '참고', link: { label: '참고 보기', href: library },
			text: '웹 페이지, 발표 자료와 영상을 원본 그대로 모아 살펴보는 곳입니다. 웹 주소는 요청으로 추가하고 PDF는 에이전트에게 건네세요.' },
		{ name: '애셋', text: '참고에서 고른 그림, 영상, 색과 글꼴이나 직접 올린 그림을 보관하는 곳입니다. 그림과 영상은 여러 덱에, 색과 글꼴은 테마에 다시 씁니다.' },
		{ name: '덱에 바로 넣기', link: { label: '덱 목록', href: decks },
			text: '한 덱에서만 쓸 그림과 영상은 그 덱의 편집기에 바로 넣으세요. 애셋 목록에는 나오지 않습니다.' }
	]);
</script>

<div class="space-y-6">
	<dl class="grid gap-3 md:grid-cols-3">
		{#each places as { name, text, link } (name)}
			<div class="border border-border p-3">
				<div class="flex min-h-6 items-center justify-between gap-2">
					<dt class="text-sm font-semibold">{name}</dt>
					{#if link}<dd class="[@media(hover:none)]:-my-3"><Button variant="link" class="touch-target h-auto px-0 underline [@media(hover:none)]:min-h-11" href={link.href}>{link.label}</Button></dd>{/if}
				</div>
				<dd class="mt-1 break-keep text-pretty">{text}</dd>
			</div>
		{/each}
	</dl>
	<section aria-labelledby="asset-examples" class="space-y-3">
		<div>
			<h2 id="asset-examples" class="text-sm font-semibold">예제</h2>
			{#if !examples || examples.assets.length}<p class="text-muted-foreground">어디에 어떻게 쓰였는지 열어 보세요. 열어 보기만 하면 내 애셋에 추가되지 않습니다.</p>{/if}
		</div>
		{#if failure}<LoadFailure inline message={failure} {retry} />
		{:else if !examples}<p role="status">예제를 불러오는 중입니다.</p>
		{:else if !examples.assets.length}<p class="text-muted-foreground">이 허브에는 예제가 없습니다.</p>
		{:else}
			<div class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))] gap-4">
				{#each examples.assets as asset (asset.id)}
					<article class="relative min-w-0 border border-border bg-background hover:border-foreground">
						<AssetPicture {asset} />
						<div class="space-y-1 p-3">
							<p class="text-muted-foreground">{asset.detail ? kinds[asset.detail.kind] : '애셋'} 예제</p>
							<button type="button" data-example={asset.id}
								class="cursor-pointer text-left text-sm font-semibold outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring"
								onclick={() => open(asset.id)}>{asset.title}</button>
							{#if exampleResults[asset.id]}<p class="text-muted-foreground">{exampleResults[asset.id].line}</p>{/if}
						</div>
					</article>
				{/each}
			</div>
		{/if}
	</section>
</div>
