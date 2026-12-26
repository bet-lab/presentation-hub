<!--
	누르면 그 열로 차례를 바꾸는 표의 머리. 지금 차례인 열에만 방향을 그리고, 다른 열은 가리키거나 초점을 둘 때 흐린 표시로 누를 수
	있음을 보인다. 표시의 자리는 늘 비워 두어 차례를 바꿔도 이름이 움직이지 않는다.
-->
<script lang="ts">
	import ArrowDownIcon from '@lucide/svelte/icons/arrow-down';
	import ArrowUpIcon from '@lucide/svelte/icons/arrow-up';
	import * as Table from '$hub-ui/ui/table/index.ts';
	import type { DeckSort, SortColumn } from './list-view.values.ts';

	let { column, label, sort, onsort, class: className, end = false }: {
		column: SortColumn;
		label: string;
		sort: DeckSort;
		onsort(sort: DeckSort): void;
		class: string;
		/** 수를 오른쪽에 맞춘 열은 머리의 이름도 수와 같은 끝에 맞추고 표시를 왼쪽에 둔다 */
		end?: boolean;
	} = $props();

	const current = $derived(sort.by(column));
	/** 다른 열에는 눌렀을 때 놓일 쪽을 보인다 */
	const Icon = $derived((current ? sort : sort.pressed(column)).descending ? ArrowDownIcon : ArrowUpIcon);
</script>

<Table.Head class={className} aria-sort={current ? (sort.descending ? 'descending' : 'ascending') : undefined}>
	<button type="button" class={[
		'group/sort -mx-1 flex h-full [@media(hover:none)]:min-w-11 max-w-[calc(100%+var(--spacing)*2)] items-center gap-0.5 rounded-xs px-1 tracking-[inherit] outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
		current && 'text-foreground', end && 'ml-auto flex-row-reverse'
	]} onclick={() => onsort(sort.pressed(column))}>
		{label}
		<Icon class={['size-3 shrink-0', !current && 'opacity-0 group-hover/sort:opacity-50 group-focus-visible/sort:opacity-50']} aria-hidden="true" />
	</button>
</Table.Head>
