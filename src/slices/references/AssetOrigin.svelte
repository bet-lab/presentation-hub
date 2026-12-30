<!-- 내 애셋과 예제가 같은 순서로 보이는 출처와 이용 조건. -->
<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { Asset } from './asset-screen.client.ts';

	/** href가 없으면 원본의 제목만 적는다. 예제의 원본은 가져오기 전에 열 곳이 없다. */
	let { asset, source }: { asset: Asset; source?: { title: string; href?: string } } = $props();
</script>

<div class="space-y-1 border-t border-border pt-3">
	<h3 class="text-sm font-semibold">출처와 이용 조건</h3>
	{#if source?.href}
		<Button variant="link" class="h-auto max-w-full justify-start px-0 text-left whitespace-normal underline [@media(hover:none)]:min-h-11" href={source.href}>{source.title}</Button>
	{:else if source}
		<p>원본 · {source.title}</p>
	{/if}
	<p>{asset.rights.note}{asset.rights.license ? ' · ' + asset.rights.license : ''}</p>
	<p class="text-muted-foreground">{asset.collected.how} · {asset.collected.at.slice(0, 10)}</p>
	{#if asset.url}<a class="underline underline-offset-4 [@media(hover:none)]:inline-block [@media(hover:none)]:py-3" target="_blank" rel="external noopener noreferrer" href={asset.url}>{asset.url}</a>{/if}
</div>
