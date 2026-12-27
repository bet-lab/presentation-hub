<script lang="ts">
	/** 가져올 덱을 고르는 목록 */
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import type { Source } from './segment-import.svelte.ts';
	import { matchesSearch } from './segment-list.client.ts';

	let { source, retry }: { source: Source; retry(): void } = $props();
	let filter = $state('');
	const listed = $derived(Array.isArray(source.decks) ? source.decks : []);
	const rows = $derived(listed.filter(({ id, title }) => matchesSearch(filter, title, id)));
	const twins = $derived(new Set(listed.map(({ title }) => title).filter((title, index, all) => all.indexOf(title) !== index)));
</script>

<Input type="search" class="shrink-0" aria-label="덱 검색" placeholder="덱 검색" bind:value={filter} />
{#if rows.length}
	<ul class="-mx-1 min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2" aria-label="가져올 덱">
		{#each rows as deck (deck.id)}
			<li>
				<button type="button" aria-current={source.at?.id === deck.id ? 'true' : undefined} title={deck.title + ' · ' + deck.id}
					class="flex min-h-10 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-current:bg-accent aria-current:font-semibold [@media(hover:none)]:min-h-11"
					onclick={() => void source.open(deck)}>
					<span class="line-clamp-2 min-w-0 flex-1 break-keep">{deck.title}{#if twins.has(deck.title)}<span class="ml-1.5 text-2xs font-normal text-muted-foreground">{deck.id}</span>{/if}</span>
					<span class="shrink-0 text-2xs font-normal tabular-nums text-muted-foreground">{deck.segmentCount}장</span>
				</button>
			</li>
		{/each}
	</ul>
{:else}
	<p class="px-1 py-2 text-muted-foreground" role="status">
		{source.decks === null ? '덱 목록을 읽는 중입니다.' : source.decks === 'failed' ? '덱 목록을 읽지 못했습니다.' :
			listed.length ? '맞는 덱이 없습니다.' : '가져올 수 있는 다른 덱이 없습니다.'}
		{#if source.decks === 'failed'}<Button variant="outline" size="sm" onclick={retry}>다시 읽기</Button>{/if}
	</p>
{/if}
