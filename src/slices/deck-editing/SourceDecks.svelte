<script lang="ts">
	/** 가져올 덱을 고르는 목록 */
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Input } from '$hub-ui/ui/input/index.ts';
	import type { Source } from './segment-import.svelte.ts';
	import { cellAfter, goToCell } from './scene-choice.client.ts';
	import { matchesSearch } from './segment-list.client.ts';
	import type { DeckChoice } from './segment-send.client.ts';

	let { source, choose, retry }: { source: Source; choose(deck: DeckChoice): void; retry(): void } = $props();
	let filter = $state('');
	let list = $state<HTMLUListElement>();
	let search = $state<HTMLElement | null>(null);
	/** 초점이 마지막으로 있던 덱. Tab은 목록에서 한 덱에만 서고, 덱 사이는 방향키로 오간다 */
	let stood = $state<string | null>(null);
	const listed = $derived(Array.isArray(source.decks) ? source.decks : []);
	const rows = $derived(listed.filter(({ id, title }) => matchesSearch(filter, title, id)));
	const stop = $derived([stood, source.at?.id].find((id) => rows.some((row) => row.id === id)) ?? rows[0]?.id);
	const twins = $derived(new Set(listed.map(({ title }) => title).filter((title, index, all) => all.indexOf(title) !== index)));

	const plain = (event: KeyboardEvent) =>
		!(event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey);

	/** 아래 방향키는 첫 덱으로 가고, 찾는 말을 적었을 때만 Enter가 첫 결과를 연다. */
	function searchKey(event: KeyboardEvent) {
		if (!plain(event)) return;
		if (event.key === 'ArrowDown' && rows.length) list?.querySelector('button')?.focus();
		else if (event.key === 'Enter' && !event.repeat && filter.trim() && rows[0]) choose(rows[0]);
		else return;
		event.preventDefault();
	}

	/** 첫 덱에서 위로 가면 검색 칸으로 돌아간다. */
	function deckKey(event: KeyboardEvent, at: number) {
		if (!plain(event)) return;
		const all = [...list?.querySelectorAll('button') ?? []];
		const next = cellAfter(all, at, event.key);
		if (next === null) return;
		event.preventDefault();
		if (next === 'search') search?.focus();
		else goToCell(all[next]);
	}
</script>

<Input type="search" class="shrink-0" aria-label="덱 검색" placeholder="덱 검색" bind:value={filter} bind:ref={search} onkeydown={searchKey} />
{#if rows.length}
	<ul class="-mx-1 min-h-0 flex-1 overflow-y-auto pb-2" aria-label="가져올 덱" bind:this={list}>
		{#each rows as deck, at (deck.id)}
			<li>
				<button type="button" data-source-deck={deck.id} aria-current={source.at?.id === deck.id ? 'true' : undefined} title={deck.title + ' · ' + deck.id}
					class="flex min-h-10 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-accent focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring aria-current:bg-accent aria-current:font-semibold [@media(hover:none)]:min-h-11"
					tabindex={deck.id === stop ? 0 : -1} onclick={() => choose(deck)} onkeydown={(event) => deckKey(event, at)} onfocus={() => { stood = deck.id; }}>
					<span class="grid min-w-0 flex-1">
						<span class="line-clamp-2 break-keep">{deck.title}</span>
						{#if twins.has(deck.title)}<span class="truncate text-2xs font-normal text-muted-foreground">{deck.id}</span>{/if}
					</span>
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
