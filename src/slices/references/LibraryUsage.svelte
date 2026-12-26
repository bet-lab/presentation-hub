<!-- 이 참고로 만든 테마와 그 테마를 쓰는 덱. 수만 적은 한 줄로 접어 두고, 펼치면 이름을 적는다. -->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { Catalog } from './browser.client.ts';
	import { deckNames } from './deck-titles.wire.ts';
	import { usageFor, type UsageTarget } from './usage.client.ts';

	let { data, target }: { data: Catalog; target: UsageTarget } = $props();
	const usage = $derived(usageFor(data, target));
	const names = $derived(deckNames(data.links?.decks ?? []));
	const title = $derived(('item' in target ? '이 항목이' : '이 묶음이') + ' 쓰인 곳');
	const workspace = $derived(page.params.name);
</script>

{#snippet head(note: string)}
	<h3 class="inline text-sm font-semibold">{title}</h3> <span class="ml-1 text-muted-foreground">{note}</span>
{/snippet}

<section data-usage aria-label={title} class="min-w-0 space-y-1">
	{#if !usage}
		<div>{@render head('불러오지 못했습니다.')}</div>
	{:else}
		{#if usage.rows.length}
			<details>
				<summary class="cursor-pointer py-1 focus-visible:outline-2 focus-visible:outline-ring [@media(hover:none)]:py-3">{@render head(`테마 ${usage.rows.length}개 · 덱 ${usage.deckCount}개`)}</summary>
				<ul class="mt-1 divide-y divide-border border-y border-border">
					{#each usage.rows as row (row.id)}
						<li class="py-2">
							<p>
								<a class="font-medium underline underline-offset-4 hover:text-selected [@media(hover:none)]:inline-flex [@media(hover:none)]:min-h-11 [@media(hover:none)]:items-center" href={workspace
									? resolve(`/(hub)/w/[name]/themes?theme=${row.id}`, { name: workspace })
									: resolve(`/(hub)/(live)/themes?theme=${row.id}`)}>{row.name}</a>
								<span class="text-muted-foreground"> · {row.status}</span>
							</p>
							{#if row.routes.length}<p>{row.routes.join(' · ')}</p>{/if}
							<p class="text-muted-foreground">{row.decks.length ? '덱 · ' + row.decks.map((id) => names.get(id) ?? id).join(', ') : '사용 덱 없음'}</p>
						</li>
					{/each}
				</ul>
			</details>
		{:else}
			<div>{@render head(usage.issues.length ? '확인한 테마에는 사용처가 없습니다.' : '아직 쓰인 곳이 없습니다.')}</div>
		{/if}
		{#if usage.issues.length}
			<details>
				<summary class="cursor-pointer font-medium [@media(hover:none)]:py-3">일부 테마 정보를 불러오지 못했습니다. 오류 {usage.issues.length}건</summary>
				<ul class="space-y-1 py-1 text-muted-foreground">
					{#each usage.issues as issue, index (index)}
						<li>{issue.file}{issue.path ? '#' + issue.path : ''} · {issue.message}</li>
					{/each}
				</ul>
			</details>
		{/if}
	{/if}
</section>
