<!--
	덱 목록 화면. 거르개 한 줄과 목록을 그린다. 목록의 꼴(표, 카드 격자)과 거르개 글은 주소의 ?view=·?q= 가 정한다.
	읽지 못한 덱은 지어낸 값 없이 id 와 읽은 쪽이 돌려준 규칙 이름·글만 보인다.
-->
<script lang="ts">
	import RefreshCwIcon from '@lucide/svelte/icons/refresh-cw';
	import SearchIcon from '@lucide/svelte/icons/search';
	import { goto, refreshAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { cn } from '$hub-ui/cn.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as InputGroup from '$hub-ui/ui/input-group/index.ts';
	import type { DeckListJson } from '../../../slices/deck-catalog/index.ts';
	import DeckGrid from './DeckGrid.svelte';
	import DeckTable from './DeckTable.svelte';
	import { filterDecks, queryOf, viewOf } from './deck-list.ts';
	import PageHeader from './PageHeader.svelte';

	let { list }: { list: DeckListJson } = $props();

	// 얕게 바꾼 보기 상태는 page.shallow 에, 처음 읽은 주소는 page.url 에 있다
	const url = $derived(new URL((page.shallow?.url ?? page.url).href));
	const view = $derived(viewOf(url));
	const query = $derived(queryOf(url));
	const shown = $derived(filterDecks(list, query));
	const total = $derived(list.decks.length + list.unreadable.length);
	const count = $derived(shown.decks.length + shown.unreadable.length);

	const setQuery = (text: string): void => {
		const kept = [...url.searchParams].filter(([key]) => key !== 'q');
		const search = new URLSearchParams(text === '' ? kept : [...kept, ['q', text]]).toString();
		void goto(search === '' ? resolve('/(hub)/decks') : resolve(`/(hub)/decks?${search}`), { replace: true, reset: false, shallow: true });
	};
</script>

<PageHeader title="덱">
	{#snippet actions()}
		<Button variant="outline" size="sm" class="border-input" onclick={() => void refreshAll()}>
			<RefreshCwIcon data-icon="inline-start" />
			다시 읽기
		</Button>
	{/snippet}
</PageHeader>

<!-- 표는 아주 넓은 화면에서 칸이 늘어지지 않게 폭을 묶는다. 카드 격자는 칸 수가 늘어나므로 묶지 않는다 -->
<div class={cn('flex w-full min-w-0 flex-1 flex-col gap-3 px-page py-3', view === 'table' && 'max-w-7xl')}>
	<div class="flex items-center justify-between gap-4">
		<InputGroup.Root class="h-control max-w-xs">
			<InputGroup.Addon>
				<SearchIcon />
			</InputGroup.Addon>
			<InputGroup.Input
				type="search"
				value={query}
				placeholder="제목이나 id 로 거르기"
				aria-label="덱 거르기"
				class="h-full text-sm md:text-sm"
				oninput={(event) => setQuery(event.currentTarget.value)}
			/>
		</InputGroup.Root>
		<p class="shrink-0 text-xs text-muted-foreground tabular-nums">
			{#if query.trim() === ''}
				덱 {total}개
			{:else}
				{total}개 가운데 {count}개
			{/if}
		</p>
	</div>

	{#if total === 0}
		<div class="flex flex-1 flex-col items-center justify-center gap-2 py-16 text-center">
			<p class="text-lg font-semibold text-balance">덱이 없습니다.</p>
			<p class="max-w-md text-pretty text-muted-foreground">
				내용 폴더의 <code class="font-mono text-xs">decks/</code> 아래에 덱 폴더를 두면 여기에 보입니다.
			</p>
		</div>
	{:else if count === 0}
		<div class="flex flex-1 flex-col items-center justify-center gap-2 py-16 text-center">
			<p class="text-lg font-semibold text-balance">거르개에 맞는 덱이 없습니다.</p>
		</div>
	{:else if view === 'grid'}
		<DeckGrid list={shown} />
	{:else}
		<DeckTable list={shown} />
	{/if}
</div>
