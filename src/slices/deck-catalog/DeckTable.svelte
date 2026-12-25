<!--
	덱 목록의 표. 줄과 열을 1px 선으로 가른다. 제목 열이 남는 폭을 받고 나머지 열은 폭이 정해져 있어, 넓은 화면에서도 값의 세로줄이
	흩어지지 않는다. 표가 본문보다 넓어지는 좁은 화면에서는 표 안에서 가로로 민다(표 부품의 칸이 넘침을 맡는다).
	제목을 고르면 편집 화면이 열린다. 경고가 있는 덱은 제목 아래에 경고마다 규칙 이름과 글을 둔다.
	읽지 못한 덱의 줄은 id 와 「읽지 못했습니다」, 규칙 이름과 글만 보이고 발표 링크가 없다.
-->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import * as Table from '$hub-ui/ui/table/index.ts';
	import DeckEditLink from './DeckEditLink.svelte';
	import DeckActions from './DeckActions.svelte';
	import FinalsLink from './FinalsLink.svelte';
	import BakeStatus from './BakeStatus.svelte';
	import IssueLines from './IssueLines.svelte';
	import { canvasText, deckName, type DeckListJson } from './list.wire.ts';

	let { list, presentUrl, workspace, finalsOf, duplicate, keep, remove }: {
		list: DeckListJson;
		presentUrl(id: string): string;
		workspace?: string;
		/** 덱에서 보관한 최종본의 수 */
		finalsOf: (id: string) => number;
		duplicate?: (id: string, opener: HTMLElement) => void;
		keep?: (id: string, title: string, etag: string, opener: HTMLElement) => void;
		remove?: (id: string, name: string, etag: string, menu: HTMLElement) => void;
	} = $props();

	// 표의 머리는 작은 라벨이다: 11px, 굵게, 자간을 조금 벌리고 보조 글의 색으로
	const HEAD = 'h-(--spacing-row) border-r px-3 text-3xs font-semibold tracking-wide text-muted-foreground last:border-r-0';
	const CELL = 'border-r px-3 py-0 last:border-r-0';
	const FIRST = 'pl-(--spacing-page)';
	const LAST = 'pr-(--spacing-page)';
	// 가리킨 줄은 틀과 같은 회색이다. 표 부품의 반투명 칠을 걷어 낸다
	const ROW = 'h-row hover:bg-muted';
</script>

<Table.Root class="min-w-3xl table-fixed border-b" aria-label="덱">
	<Table.Header class="bg-muted">
		<Table.Row class="hover:bg-transparent">
			<Table.Head class="{HEAD} {FIRST}">제목</Table.Head>
			<Table.Head class="{HEAD} w-36">id</Table.Head>
			<Table.Head class="{HEAD} w-24">화면 비율</Table.Head>
			<Table.Head class="{HEAD} w-24">테마</Table.Head>
			<Table.Head class="{HEAD} w-16 text-right">구간</Table.Head>
			{#if workspace === undefined}<Table.Head class="{HEAD} w-16 text-right">최종본</Table.Head>{/if}
			<Table.Head class="{HEAD} w-16 text-right">경고</Table.Head>
			<Table.Head class="{HEAD} {LAST} w-28 [@media(hover:none)]:w-36">동작</Table.Head>
		</Table.Row>
	</Table.Header>
	<Table.Body>
		{#each list.decks as deck (deck.id)}
			{@const name = deckName(deck)}
			<Table.Row class={ROW} data-testid="deck-row" data-deck-id={deck.id}>
				<Table.Cell class="{CELL} {FIRST} py-1.5 whitespace-normal">
					<DeckEditLink {deck} {workspace} />
					{#if deck.bake}
						<div class="mt-0.5">
							<BakeStatus id={deck.id} {name} bake={deck.bake} />
						</div>
					{/if}
					{#if deck.warnings.length > 0}
						<div class="mt-0.5">
							<IssueLines issues={deck.warnings} tone="warning" />
						</div>
					{/if}
				</Table.Cell>
				<Table.Cell class="{CELL} truncate font-mono text-2xs text-muted-foreground" title={deck.id}>{deck.id}</Table.Cell>
				<Table.Cell class="{CELL} tabular-nums">{canvasText(deck.canvas)}</Table.Cell>
				<Table.Cell class="{CELL} truncate font-mono text-2xs" title={deck.theme}>{deck.theme}</Table.Cell>
				<Table.Cell class="{CELL} text-right tabular-nums">{deck.segmentCount}</Table.Cell>
				{#if workspace === undefined}
					<Table.Cell class="{CELL} text-right"><FinalsLink id={deck.id} count={finalsOf(deck.id)} bare /></Table.Cell>
				{/if}
				<Table.Cell class="{CELL} text-right">
					{#if deck.warnings.length > 0}
						<span class="inline-flex items-center gap-1 font-medium text-warning tabular-nums" data-testid="deck-warning-count">
							<TriangleAlertIcon class="size-3.5" aria-hidden="true" />
							<span class="sr-only">경고</span>
							{deck.warnings.length}
						</span>
					{/if}
				</Table.Cell>
				<Table.Cell class="{CELL} {LAST}">
					<DeckActions id={deck.id} tag={deck.tag} {name} {presentUrl} {duplicate} {keep} {remove} />
				</Table.Cell>
			</Table.Row>
		{/each}
		{#each list.unreadable as deck (deck.id)}
			<Table.Row class={ROW} data-testid="deck-row" data-deck-id={deck.id} data-unreadable="">
				<Table.Cell class="{CELL} {FIRST}">
					<span class="flex items-center gap-1.5 font-medium text-destructive">
						<CircleAlertIcon class="size-3.5 shrink-0" aria-hidden="true" />
						<span class="truncate">읽지 못했습니다</span>
					</span>
				</Table.Cell>
				<Table.Cell class="{CELL} truncate font-mono text-2xs text-muted-foreground" title={deck.id}>{deck.id}</Table.Cell>
				<Table.Cell colspan={workspace === undefined ? 6 : 5} class="{CELL} {LAST} py-1.5 whitespace-normal">
					<IssueLines issues={deck.errors} tone="destructive" />
				</Table.Cell>
			</Table.Row>
		{/each}
	</Table.Body>
</Table.Root>
