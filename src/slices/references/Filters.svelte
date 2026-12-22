<!-- 모든 거르개는 주소에서 복원하고 한글 조합 중에는 이동을 미룬다. -->
<script lang="ts">
	import { Input } from '$hub-ui/ui/input/index.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { kinds, type Filters } from './filters.client.ts';

	let { tags, filters, change }: {
		tags: string[]; filters: Filters; change: (name: string, value: string | null) => void;
	} = $props();
</script>

<div class="flex flex-wrap items-center gap-2">
	<div class="min-w-0 flex-1 basis-44 sm:max-w-80">
		<Input id="library-search" aria-label="참고 검색" placeholder="참고 검색" value={filters.search}
			oninput={(event) => { if (!(event instanceof InputEvent && event.isComposing)) change('q', event.currentTarget.value); }}
			oncompositionend={(event) => change('q', event.currentTarget.value)} />
	</div>
	<Button variant={filters.favorites ? 'secondary' : 'outline'} aria-pressed={filters.favorites}
		onclick={() => change('favorites', filters.favorites ? null : '1')}>즐겨찾기</Button>
	<Button variant="outline" aria-pressed={filters.dense}
		onclick={() => change('dense', filters.dense ? null : '1')}>작은 타일</Button>
</div>
<div class="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-2">
	<div class="flex flex-wrap gap-1" role="group" aria-label="종류">
		{#each Object.entries(kinds) as [key, name] (key)}
			<Button variant={filters.tab === key ? 'secondary' : 'ghost'} aria-pressed={filters.tab === key}
				onclick={() => change('tab', key)}>{name}</Button>
		{/each}
	</div>
	<label class="flex min-w-0 items-center gap-2 text-muted-foreground">
		태그
		<select class="h-7 min-w-0 rounded-md border border-input bg-background px-2 text-foreground focus-visible:ring-2 focus-visible:ring-ring"
			aria-label="태그" value={filters.tag} onchange={(event) => change('tag', event.currentTarget.value)}>
			<option value="">전체</option>
			{#each tags as option (option)}<option value={option}>{option}</option>{/each}
		</select>
	</label>
</div>
