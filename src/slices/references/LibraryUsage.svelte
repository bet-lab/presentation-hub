<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { Catalog } from './browser.client.ts';
	import { usageFor, type UsageTarget } from './usage.client.ts';

	let { data, target, copy }: {
		data: Catalog; target: UsageTarget; copy: (target: { theme: string }) => void;
	} = $props();
	const usage = $derived(usageFor(data, target));
	const heading = $props.id();
	const workspace = $derived(page.params.name);
</script>

<section aria-labelledby={heading} class="min-w-0 space-y-2">
	<div class="flex flex-wrap items-baseline justify-between gap-1">
		<h3 id={heading} class="text-sm font-semibold">{'item' in target ? '이 항목이' : '이 묶음이'} 쓰인 곳</h3>
		{#if usage?.rows.length}
			<span class="text-muted-foreground">테마 {usage.rows.length}개 · 덱 {usage.deckCount}개</span>
		{/if}
	</div>
	{#if !usage}
		<p class="text-muted-foreground">사용처를 불러오지 못했습니다.</p>
	{:else}
		{#if usage.issues.length}
			<details>
				<summary class="cursor-pointer font-medium">일부 테마 정보를 불러오지 못했습니다. 오류 {usage.issues.length}건</summary>
				<ul class="space-y-1 py-1 text-muted-foreground">
					{#each usage.issues as issue, index (index)}
						<li>{issue.file}{issue.path ? '#' + issue.path : ''} · {issue.message}</li>
					{/each}
				</ul>
			</details>
		{/if}
		{#if usage.rows.length}
			<ul class="divide-y divide-border border-y border-border">
				{#each usage.rows as row (row.id)}
					<li class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
						<div class="min-w-0 flex-1 basis-40">
							<p>
								<a class="font-medium underline underline-offset-4 hover:text-selected" href={workspace
									? resolve(`/(hub)/w/[name]/themes?theme=${row.id}`, { name: workspace })
									: resolve(`/(hub)/(live)/themes?theme=${row.id}`)}>{row.name}</a>
								<span class="text-muted-foreground"> · {row.status}</span>
							</p>
							{#if row.routes.length}<p>{row.routes.join(' · ')}</p>{/if}
							<p class="text-muted-foreground">{row.decks.length ? '덱 · ' + row.decks.join(', ') : '사용 덱 없음'}</p>
						</div>
						<Button variant="outline" size="sm" aria-label={row.name + ' 테마 참조 복사'}
							onclick={() => copy({ theme: row.id })}>테마 참조 복사</Button>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="text-muted-foreground">{usage.issues.length ? '확인한 테마에는 사용처가 없습니다.' : '아직 쓰인 곳이 없습니다.'}</p>
		{/if}
	{/if}
</section>
