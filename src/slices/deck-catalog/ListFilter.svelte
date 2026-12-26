<!-- 목록을 거르는 칸. 글은 주소의 보기 상태이고, 이 부품은 받은 값을 그리고 바꾸려는 값을 알리기만 한다. -->
<script lang="ts">
	import SearchIcon from '@lucide/svelte/icons/search';
	import * as InputGroup from '$hub-ui/ui/input-group/index.ts';
	import type { DeckQuery } from './list-view.values.ts';

	let { query, label, placeholder, onquery }: {
		query: DeckQuery;
		label: string;
		placeholder: string;
		onquery?: (text: string) => void;
	} = $props();
</script>

<InputGroup.Root class="min-w-0 max-w-xs bg-background dark:bg-background">
	<InputGroup.Addon>
		<SearchIcon />
	</InputGroup.Addon>
	<InputGroup.Input
		type="search"
		value={query.text}
		{placeholder}
		aria-label={label}
		class="text-ellipsis"
		disabled={!onquery}
		oninput={(event) => onquery?.(event.currentTarget.value)}
	/>
</InputGroup.Root>
