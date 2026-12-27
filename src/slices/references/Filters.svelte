<!-- 모든 거르개는 주소에서 복원하고 한글 조합 중에는 이동을 미룬다. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import SmallTiles from '@lucide/svelte/icons/grid-3x3';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import SearchField from '$hub-ui/parts/SearchField.svelte';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import Toolbar from '$hub-ui/parts/Toolbar.svelte';
	import { opinions, type Filters } from './filters.client.ts';

	let { kinds, tags, counts, filters, status, change, reset, height = $bindable(0), children }: {
		/** 단추로 둘 종류. 주소에 적는 값과 이름의 짝이다. */
		kinds: [string, string][];
		tags: string[]; counts: Record<keyof typeof opinions, number>; filters: Filters; status: string; reset: () => void; change: (name: string, value: string | null) => void; height?: number;
		/** 줄 끝에 놓을 단추. */
		children: Snippet;
	} = $props();
</script>

<Toolbar wrap {status} bind:height>
	<SearchField id="library-search" label="참고 검색" placeholder="참고 검색" value={filters.search}
		oninput={(event) => { if (!(event instanceof InputEvent && event.isComposing)) change('q', event.currentTarget.value); }}
		oncompositionend={(event) => change('q', event.currentTarget.value)} />
	<div class="flex flex-wrap gap-1" role="group" aria-label="종류">
		{#each kinds as [key, name] (key)}
			<ToggleButton variant="ghost" pressed={filters.tab === key} onclick={() => change('tab', key)}>{name}</ToggleButton>
		{/each}
	</div>
	<label class="flex min-w-0 items-center gap-2 text-muted-foreground">
		태그
		<NativeSelect class="w-24 md:w-27" aria-label="태그" value={filters.tag} onchange={(event) => change('tag', event.currentTarget.value)}>
			<option value="">전체</option>
			{#each tags as option (option)}<option value={option}>{option}</option>{/each}
		</NativeSelect>
	</label>
	<label class="flex min-w-0 items-center gap-2 text-muted-foreground">
		평가
		<NativeSelect class="w-28" aria-label="평가" value={filters.mark} onchange={(event) => change('mark', event.currentTarget.value)}>
			<option value="">전체</option>
			<option value="like">{opinions.like} {counts.like}</option>
			<option value="dislike">{opinions.dislike} {counts.dislike}</option>
			<option value="none">{opinions.none} {counts.none}</option>
		</NativeSelect>
	</label>
	<ToggleButton pressed={filters.favorites} onclick={() => change('favorites', filters.favorites ? null : '1')}>즐겨찾기</ToggleButton>
	{#if filters.search || filters.tab || filters.tag || filters.mark || filters.favorites}
		<Button variant="outline" onclick={reset}>필터 초기화</Button>
	{/if}
	{#snippet end()}
		<ToggleButton size="icon" class="[@media(hover:none)]:min-w-11" aria-label="작은 타일" title="작은 타일" pressed={filters.dense}
			onclick={() => change('dense', filters.dense ? null : '1')}><SmallTiles /></ToggleButton>
		{@render children()}
	{/snippet}
</Toolbar>
