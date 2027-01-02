<!--
	덱 목록의 표. 줄과 열을 1px 선으로 가른다. 제목 열이 남는 폭을 받고 나머지 열은 폭이 정해져 있어, 넓은 화면에서도 값의 세로줄이
	흩어지지 않는다. 옆으로 밀지 않아도 동작 열이 보이게 자리가 좁아지면 열을 줄인다. 먼저 id·화면 비율·테마를, 휴대폰에서는 제목과
	동작만 남기고 수정한 때를 제목 아래에 둔다.
	머리를 누르면 그 열의 차례로 놓는다. 읽지 못한 덱은 어느 차례에서나 맨 뒤다.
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
	import EditedAt from './EditedAt.svelte';
	import IssueLines from './IssueLines.svelte';
	import SortHead from './SortHead.svelte';
	import type { DeckSort } from './list-view.values.ts';
	import { canvasText, deckName, shownBake, type DeckListJson } from './list.wire.ts';

	let { list, sort, onsort, themeName, editUrl, presentUrl, workspace, finalsOf, cite, requestExport, duplicate, rename, keep, remove }: {
		/** 이미 sort의 차례대로 놓인 목록 */
		list: DeckListJson;
		sort: DeckSort;
		onsort(sort: DeckSort): void;
		/** 테마 화면이 부르는 이름. 아직 모르면 빈 글이다 */
		themeName(id: string): string;
		editUrl(id: string): string;
		presentUrl(id: string): string;
		workspace?: string;
		/** 덱에서 보관한 최종본의 수 */
		finalsOf: (id: string) => number;
		cite(id: string, name: string): void;
		requestExport: (id: string, opener: HTMLElement) => void;
		duplicate?: (id: string, name: string, opener: HTMLElement) => void;
		rename?: (id: string, name: string, etag: string, opener: HTMLElement) => void;
		keep?: (id: string, title: string, opener: HTMLElement) => void;
		remove?: (id: string, name: string, etag: string, menu: HTMLElement) => void;
	} = $props();

	/** 최종본은 라이브에만 있다 */
	const live = $derived(workspace === undefined);
	/** 표가 설 자리의 폭(px). DeckSkeleton 도 같은 폭에서 열을 줄인다 */
	let width = $state(0);
	/** 재기 전에는 모든 열이 있는 표다 */
	const all = $derived(width === 0 || width >= 960);
	const some = $derived(width === 0 || width >= 672);

	const quick = $derived(width >= 1100 || (!all && width >= 736));
	const HEAD = 'h-(--spacing-row) [@media(hover:none)]:h-12 border-r px-3 text-xs font-semibold text-muted-foreground last:border-r-0';
	const CELL = 'border-r px-3 py-0 last:border-r-0';
	const FIRST = 'pl-(--spacing-page)';
	const LAST = 'pr-(--spacing-page)';
	// 가리킨 줄은 틀과 같은 회색이다. 표 부품의 반투명 칠을 걷어 낸다
	const ROW = 'h-row hover:bg-muted';
</script>

<div bind:clientWidth={width}>
	<Table.Root class="table-fixed border-b" aria-label="덱">
		<Table.Header class="bg-muted">
			<Table.Row class="hover:bg-transparent">
				<SortHead class="{HEAD} {FIRST}" column="title" label="제목" {sort} {onsort} />
				{#if all}<SortHead class="{HEAD} w-36" column="id" label="id" {sort} {onsort} />{/if}
				{#if some}<SortHead class="{HEAD} w-26" column="edited" label="마지막 수정" {sort} {onsort} />{/if}
				{#if all}
					<SortHead class="{HEAD} w-24" column="canvas" label="화면 비율" {sort} {onsort} />
					<SortHead class="{HEAD} w-40" column="theme" label="테마" {sort} {onsort} />
				{/if}
				{#if some}
					<SortHead class="{HEAD} w-21" column="segments" label="슬라이드" end {sort} {onsort} />
					{#if live}<Table.Head class="{HEAD} w-16 text-right">최종본</Table.Head>{/if}
					<SortHead class="{HEAD} w-16" column="warnings" label="경고" end {sort} {onsort} />
				{/if}
				<Table.Head class="{HEAD} {LAST} {quick ? 'w-52 [@media(hover:none)]:w-68' : 'w-40 [@media(hover:none)]:w-48'}">동작</Table.Head>
			</Table.Row>
		</Table.Header>
		<Table.Body>
			{#each list.decks as deck (deck.id)}
				{@const name = deckName(deck)}
				{@const bake = shownBake(deck)}
				<Table.Row class={ROW} data-testid="deck-row" data-deck-id={deck.id}>
					<Table.Cell class="{CELL} {FIRST} py-1.5 whitespace-normal [@media(hover:none)]:pt-3">
						<DeckEditLink {deck} {workspace} />
						{#if deck.excluded || bake || !some}
							<div class={['mt-0.5 flex min-w-0 items-baseline justify-between gap-x-2 text-2xs text-muted-foreground', deck.excluded && 'flex-wrap break-keep']}>
								{#if deck.excluded}<span class={some ? '' : 'basis-full'}>발표 {deck.segmentCount}장 · {deck.excluded}장 제외</span>{/if}
								{#if bake}<BakeStatus id={deck.id} {workspace} {name} {bake} />
								{:else if !deck.excluded && deck.segmentCount === 0}<span>슬라이드가 없습니다</span>{/if}
								{#if !some && deck.edited !== undefined}<EditedAt at={deck.edited} />{/if}
							</div>
						{/if}
						{#if deck.warnings.length > 0}
							<div class="mt-0.5">
								<IssueLines issues={deck.warnings} tone="warning" />
							</div>
						{/if}
					</Table.Cell>
					{#if all}<Table.Cell class="{CELL} truncate font-mono text-2xs text-muted-foreground" title={deck.id}>{deck.id}</Table.Cell>{/if}
					{#if some}<Table.Cell class={CELL}>{#if deck.edited !== undefined}<EditedAt at={deck.edited} />{/if}</Table.Cell>{/if}
					{#if all}
						<Table.Cell class="{CELL} tabular-nums">{canvasText(deck.canvas)}</Table.Cell>
						<Table.Cell class="{CELL} truncate" title={themeName(deck.theme)}>{themeName(deck.theme)}</Table.Cell>
					{/if}
					{#if some}
						<Table.Cell class="{CELL} text-right tabular-nums">{deck.segmentCount}</Table.Cell>
						{#if live}<Table.Cell class="{CELL} text-right"><FinalsLink id={deck.id} count={finalsOf(deck.id)} bare /></Table.Cell>{/if}
						<Table.Cell class="{CELL} text-right">
							{#if deck.warnings.length > 0}
								<span class="inline-flex items-center gap-1 font-medium text-warning tabular-nums" data-testid="deck-warning-count">
									<TriangleAlertIcon class="size-3.5" aria-hidden="true" />
									<span class="sr-only">경고</span>
									{deck.warnings.length}
								</span>
							{/if}
						</Table.Cell>
					{/if}
					<Table.Cell class="{CELL} {LAST}">
						<DeckActions {workspace} id={deck.id} tag={deck.tag} {name} empty={deck.segmentCount === 0} {editUrl} {presentUrl} {cite} {requestExport} {duplicate} {rename} {keep} {remove} />
					</Table.Cell>
				</Table.Row>
			{/each}
			{#each list.unreadable as deck (deck.id)}
				<Table.Row class={ROW} data-testid="deck-row" data-deck-id={deck.id} data-unreadable="">
					<Table.Cell colspan={all ? 1 : some ? (live ? 6 : 5) : 2} class="{CELL} {FIRST} {all ? '' : 'py-1.5 whitespace-normal'}">
						<span class="flex items-center gap-1.5 font-medium text-destructive">
							<CircleAlertIcon class="size-3.5 shrink-0" aria-hidden="true" />
							<span class="truncate">덱을 불러오지 못했습니다.</span>
						</span>
						{#if !all}
							<p class="truncate font-mono text-2xs text-muted-foreground" title={deck.id}>{deck.id}</p>
							<IssueLines issues={deck.errors} tone="destructive" />
						{/if}
					</Table.Cell>
					{#if all}
						<Table.Cell class="{CELL} truncate font-mono text-2xs text-muted-foreground" title={deck.id}>{deck.id}</Table.Cell>
						<Table.Cell colspan={live ? 7 : 6} class="{CELL} {LAST} py-1.5 whitespace-normal">
							<IssueLines issues={deck.errors} tone="destructive" />
						</Table.Cell>
					{/if}
				</Table.Row>
			{/each}
		</Table.Body>
	</Table.Root>
</div>
