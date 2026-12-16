<!--
	덱 목록의 표. 제목을 고르면 발표 화면이 새 창으로 열리고, 줄의 동작은 편집이다.
	줄과 열을 1px 선으로 가른 표다. 제목 열이 남는 폭을 받고 나머지 열은 폭이 정해져 있어, 넓은 화면에서도 값의 세로줄이 흩어지지 않는다.
-->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { resolve } from '$app/paths';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Table from '$hub-ui/ui/table/index.ts';
	import type { DeckListJson } from '../../../slices/deck-catalog/index.ts';
	import { canvasText } from './deck-list.ts';

	let { list }: { list: DeckListJson } = $props();

	// 표의 머리는 작은 라벨이다: 11px, 굵게, 자간을 조금 벌리고 보조 글의 색으로
	const HEAD = 'h-(--spacing-row) border-r px-3 text-3xs font-semibold tracking-wide text-muted-foreground last:border-r-0';
	const CELL = 'border-r px-3 py-0 last:border-r-0';
	const FIRST = 'pl-(--spacing-page)';
	const LAST = 'pr-(--spacing-page)';
</script>

<Table.Root class="min-w-3xl table-fixed border-b">
	<Table.Header class="bg-muted">
		<Table.Row class="hover:bg-transparent">
			<Table.Head class="{HEAD} {FIRST}">제목</Table.Head>
			<Table.Head class="{HEAD} w-52">id</Table.Head>
			<Table.Head class="{HEAD} w-28">캔버스</Table.Head>
			<Table.Head class="{HEAD} w-28">테마</Table.Head>
			<Table.Head class="{HEAD} w-20">경고</Table.Head>
			<Table.Head class="{HEAD} {LAST} w-20 text-right"><span class="sr-only">동작</span></Table.Head>
		</Table.Row>
	</Table.Header>
	<Table.Body>
		{#each list.decks as deck (deck.id)}
			<Table.Row class="h-row hover:bg-muted">
				<Table.Cell class="{CELL} {FIRST} py-1.5 whitespace-normal">
					<a
						href={resolve('/decks/[id]/present', { id: deck.id })}
						target="_blank"
						rel="noopener"
						title={deck.title}
						class="-mx-1 block truncate rounded-xs px-1 font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
					>
						{deck.title}
					</a>
					{#each deck.warnings as warning (warning.path + warning.rule)}
						<p class="mt-0.5 flex min-w-0 items-baseline gap-2 text-2xs text-muted-foreground">
							<code class="shrink-0 font-mono text-warning">{warning.rule}</code>
							<span class="truncate" title={warning.message}>{warning.message}</span>
						</p>
					{/each}
				</Table.Cell>
				<Table.Cell class="{CELL} truncate font-mono text-2xs text-muted-foreground" title={deck.id}>{deck.id}</Table.Cell>
				<Table.Cell class="{CELL} tabular-nums">{canvasText(deck.canvas)}</Table.Cell>
				<Table.Cell class="{CELL} truncate font-mono text-2xs" title={deck.theme}>{deck.theme}</Table.Cell>
				<Table.Cell class={CELL}>
					{#if deck.warnings.length > 0}
						<span class="inline-flex items-center gap-1 font-medium text-warning tabular-nums">
							<TriangleAlertIcon class="size-3.5" aria-hidden="true" />
							<span class="sr-only">경고</span>
							{deck.warnings.length}
						</span>
					{/if}
				</Table.Cell>
				<Table.Cell class="{CELL} {LAST} text-right">
					<Button variant="outline" size="sm" href={resolve('/(hub)/decks/[id]/edit', { id: deck.id })}>편집</Button>
				</Table.Cell>
			</Table.Row>
		{/each}
		{#each list.unreadable as deck (deck.id)}
			<Table.Row class="h-row hover:bg-muted">
				<Table.Cell class="{CELL} {FIRST}">
					<span class="flex items-center gap-1.5 font-medium text-destructive">
						<CircleAlertIcon class="size-3.5 shrink-0" aria-hidden="true" />
						<span class="truncate">읽지 못했습니다</span>
					</span>
				</Table.Cell>
				<Table.Cell class="{CELL} truncate font-mono text-2xs text-muted-foreground" title={deck.id}>{deck.id}</Table.Cell>
				<Table.Cell colspan={4} class="{CELL} {LAST} py-1.5 whitespace-normal">
					{#each deck.errors as error (error.path + error.rule)}
						<p class="flex min-w-0 items-baseline gap-2 text-2xs text-muted-foreground">
							<code class="shrink-0 font-mono text-destructive">{error.rule}</code>
							<span class="line-clamp-2 text-balance" title={error.message}>{error.message}</span>
						</p>
					{/each}
				</Table.Cell>
			</Table.Row>
		{/each}
	</Table.Body>
</Table.Root>
