<!--
	덱 목록의 조작부 줄. 본문 맨 위의 한 줄이고 머리줄 바로 아래에 붙어, 긴 목록을 내려도 보인다(머리줄보다 아래 층, 바탕을 깔아
	아래 목록이 비치지 않는다). 왼쪽에 거르개, 오른쪽에 덱 수와 꼴 바꾸기를 둔다.
	거르개의 글과 고른 꼴은 주소의 보기 상태이고, 이 부품은 받은 값을 그리고 바꾸려는 값을 알리기만 한다.
	꼴 바꾸기는 붙어 있는 두 칸짜리 고르기 단추다. 하나는 늘 골라져 있다(고른 칸을 다시 눌러도 풀리지 않는다). 고른 칸은 회색 칠로만 보인다.
-->
<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import LayoutGridIcon from '@lucide/svelte/icons/layout-grid';
	import SearchIcon from '@lucide/svelte/icons/search';
	import TableIcon from '@lucide/svelte/icons/table';
	import * as InputGroup from '$hub-ui/ui/input-group/index.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import * as Tooltip from '$hub-ui/ui/tooltip/index.ts';
	import { ListForm, type DeckQuery } from './list-view.values.ts';

	let {
		query,
		form,
		count,
		onquery,
		onform,
		oncreate,
		element = $bindable(null)
	}: {
		query: DeckQuery;
		form: ListForm;
		/** 덱 수의 문장. 목록을 받기 전에는 null 이다 */
		count: string | null;
		onquery?: (text: string) => void;
		oncreate?: (trigger: HTMLElement) => void;
		onform?: (form: ListForm) => void;
		/** 조작부 줄의 요소. 목록이 이 줄에 가린 높이를 잰다 */
		element?: HTMLElement | null;
	} = $props();

	const FORMS = [
		{ form: ListForm.GRID, label: '카드로 보기', Icon: LayoutGridIcon },
		{ form: ListForm.TABLE, label: '표로 보기', Icon: TableIcon }
	];

	// 고르기 단추가 고른 칸을 다시 눌러 빈 값을 알리면 무시해, 고른 칸이 그대로 남는다
	const pick = (name: string): void => {
		if (name !== '') onform?.(ListForm.of(name));
	};
</script>

<div
	bind:this={element}
	class="sticky top-bar z-5 flex h-bar shrink-0 items-center justify-between gap-2 sm:gap-4 border-b bg-background px-page"
	data-testid="deck-toolbar"
>
	<InputGroup.Root class="min-w-0 max-w-xs bg-background dark:bg-background">
		<InputGroup.Addon>
			<SearchIcon />
		</InputGroup.Addon>
		<InputGroup.Input
			type="search"
			value={query.text}
			placeholder="제목이나 id 로 거르기"
			aria-label="덱 거르기"
			disabled={!onquery}
			oninput={(event) => onquery?.(event.currentTarget.value)}
		/>
	</InputGroup.Root>
	<div class="flex shrink-0 items-center gap-2 sm:gap-3">
		{#if count !== null}
			<p class="text-2xs text-muted-foreground tabular-nums max-sm:sr-only" data-testid="deck-count">{count}</p>
		{/if}
		<ToggleGroup.Root type="single" variant="outline" aria-label="목록의 꼴" disabled={!onform} bind:value={() => form.name, pick}>
			{#each FORMS as item (item.form.name)}
				<Tooltip.Root>
					<Tooltip.Trigger>
						{#snippet child({ props })}
							<ToggleGroup.Item
								{...props}
								value={item.form.name}
								aria-label={item.label}
								class="text-muted-foreground data-[state=on]:bg-accent data-[state=on]:text-accent-foreground"
							>
								<item.Icon />
							</ToggleGroup.Item>
						{/snippet}
					</Tooltip.Trigger>
					<Tooltip.Content>{item.label}</Tooltip.Content>
				</Tooltip.Root>
			{/each}
		</ToggleGroup.Root>
		<Button data-new-deck disabled={!oncreate} onclick={(e) => oncreate?.(e.currentTarget)}>새 덱</Button>
	</div>
</div>
