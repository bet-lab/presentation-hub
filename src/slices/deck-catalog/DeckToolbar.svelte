<!--
	덱 목록의 조작부 줄. 공용 도구 줄(Toolbar)의 왼쪽에 목록 이동과 검색 칸, 오른쪽에 덱 수와 최근 삭제한 덱, 꼴 바꾸기, 새 덱을 둔다.
	검색의 글과 고른 꼴은 주소의 보기 상태이고, 이 부품은 받은 값을 그리고 바꾸려는 값을 알리기만 한다.
	꼴 바꾸기는 붙어 있는 두 칸짜리 고르기 단추다. 하나는 늘 골라져 있다(고른 칸을 다시 눌러도 풀리지 않는다). 고른 칸은 칠과 아이콘으로 표시한다.
-->
<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import ArchiveRestoreIcon from '@lucide/svelte/icons/archive-restore';
	import LayoutGridIcon from '@lucide/svelte/icons/layout-grid';
	import TableIcon from '@lucide/svelte/icons/table';
	import SearchField from '$hub-ui/parts/SearchField.svelte';
	import Toolbar from '$hub-ui/parts/Toolbar.svelte';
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
		onremoved,
		element = $bindable(null)
	}: {
		query: DeckQuery;
		form: ListForm;
		/** 덱 수의 문장. 목록을 받기 전에는 null 이다 */
		count: string | null;
		onquery?: (text: string) => void;
		oncreate?: (trigger: HTMLElement) => void;
		onform?: (form: ListForm) => void;
		/** 지운 덱을 되찾는 창을 연다 */
		onremoved?: (trigger: HTMLElement) => void;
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

<Toolbar views bind:element data-testid="deck-toolbar">
	<SearchField class="shrink-0 @max-xl:max-w-none"
		value={query.text}
		label="덱 검색"
		placeholder="제목 또는 ID"
		disabled={!onquery}
		oninput={(event) => onquery?.(event.currentTarget.value)}
	/>
	{#snippet end()}
		{#if count !== null}
			<p class="text-2xs text-muted-foreground tabular-nums max-sm:sr-only" data-testid="deck-count">{count}</p>
		{/if}
		<!-- 휴대폰에서는 이 묶음이 줄 하나를 따로 써서 글이 든다. 검색 칸과 한 줄에 서는 중간 폭에서만 글을 읽기 프로그램에 남긴다. -->
		<Button variant="ghost" class="text-muted-foreground [@media(hover:none)]:min-w-11" title="최근 삭제한 덱" data-removed-decks
			disabled={!onremoved} onclick={(e) => onremoved?.(e.currentTarget)}>
			<ArchiveRestoreIcon aria-hidden="true" /><span class="@xl:@max-4xl:sr-only">최근 삭제한 덱</span>
		</Button>
		<ToggleGroup.Root type="single" variant="outline" aria-label="보기 방식" disabled={!onform} bind:value={() => form.name, pick}>
			{#each FORMS as item (item.form.name)}
				<Tooltip.Root>
					<Tooltip.Trigger>
						{#snippet child({ props })}
							<ToggleGroup.Item
								{...props}
								value={item.form.name}
								aria-label={item.label}
								class="text-muted-foreground [@media(hover:none)]:min-w-11 data-[state=on]:bg-selected/10 data-[state=on]:text-selected"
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
	{/snippet}
</Toolbar>
