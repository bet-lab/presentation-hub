<!--
	덱 목록의 표. 제목을 고르면 발표 화면이 새 창으로 열리고, 줄의 동작은 편집이다.
	표의 머리는 굵은 아래선으로 닫고, 줄은 가는 선으로 가른다. id·캔버스·테마처럼 글자 하나하나가 뜻인 값은 고정폭이다.
	경고는 색만으로 알리지 않는다. 노란 바탕의 꼬리표와 세모 아이콘으로 보인다.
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

	const HEAD = 'h-control text-2xs font-medium text-muted-foreground';
	// 줄의 높이는 h-row 가 정한다. 칸의 안쪽 여백은 가장 큰 내용(편집 단추)과 줄의 선을 합쳐도 그 높이를 넘지 않게 둔다
	const CELL = 'py-0.5';
	const VALUE = 'truncate font-mono text-xs';
</script>

<Table.Root class="min-w-3xl table-fixed text-sm">
	<Table.Header>
		<Table.Row class="border-foreground hover:bg-transparent">
			<Table.Head class="{HEAD} w-2/5">제목</Table.Head>
			<Table.Head class="{HEAD} w-1/5">id</Table.Head>
			<Table.Head class="{HEAD} w-1/8">캔버스</Table.Head>
			<Table.Head class="{HEAD} w-1/10">테마</Table.Head>
			<Table.Head class="{HEAD} w-1/12">경고</Table.Head>
			<Table.Head class="{HEAD} text-right"><span class="sr-only">동작</span></Table.Head>
		</Table.Row>
	</Table.Header>
	<Table.Body>
		{#each list.decks as deck (deck.id)}
			<Table.Row class="h-row hover:bg-muted">
				<Table.Cell class="{CELL} whitespace-normal">
					<a
						href={resolve('/decks/[id]/present', { id: deck.id })}
						target="_blank"
						rel="noopener"
						title={deck.title}
						class="block truncate font-medium underline-offset-4 hover:underline"
					>
						{deck.title}
					</a>
					{#each deck.warnings as warning (warning.path + warning.rule)}
						<p class="mt-0.5 mb-1 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
							<code class="shrink-0 bg-warning px-1 font-mono text-2xs font-medium text-warning-foreground">{warning.rule}</code>
							<span class="truncate" title={warning.message}>{warning.message}</span>
						</p>
					{/each}
				</Table.Cell>
				<Table.Cell class="{CELL} {VALUE} text-muted-foreground" title={deck.id}>{deck.id}</Table.Cell>
				<Table.Cell class="{CELL} {VALUE} tabular-nums">{canvasText(deck.canvas)}</Table.Cell>
				<Table.Cell class="{CELL} {VALUE}" title={deck.theme}>{deck.theme}</Table.Cell>
				<Table.Cell class={CELL}>
					{#if deck.warnings.length > 0}
						<span class="inline-flex h-5 items-center gap-1 bg-warning px-1.5 font-mono text-xs font-medium text-warning-foreground tabular-nums">
							<TriangleAlertIcon class="size-3" aria-hidden="true" />
							<span class="sr-only">경고</span>
							{deck.warnings.length}
						</span>
					{/if}
				</Table.Cell>
				<Table.Cell class="{CELL} text-right">
					<Button variant="outline" size="xs" class="border-input" href={resolve('/(hub)/decks/[id]/edit', { id: deck.id })}>편집</Button>
				</Table.Cell>
			</Table.Row>
		{/each}
		{#each list.unreadable as deck (deck.id)}
			<Table.Row class="h-row hover:bg-muted">
				<Table.Cell class={CELL}>
					<span class="flex items-center gap-1.5 font-medium text-destructive">
						<CircleAlertIcon class="size-3.5 shrink-0" aria-hidden="true" />
						<span class="truncate">읽지 못했습니다</span>
					</span>
				</Table.Cell>
				<Table.Cell class="{CELL} {VALUE} text-muted-foreground" title={deck.id}>{deck.id}</Table.Cell>
				<Table.Cell colspan={4} class="{CELL} whitespace-normal">
					{#each deck.errors as error (error.path + error.rule)}
						<p class="flex min-w-0 items-baseline gap-2 text-xs text-muted-foreground">
							<code class="shrink-0 font-mono font-medium text-destructive">{error.rule}</code>
							<span class="line-clamp-2 text-balance" title={error.message}>{error.message}</span>
						</p>
					{/each}
				</Table.Cell>
			</Table.Row>
		{/each}
	</Table.Body>
</Table.Root>
