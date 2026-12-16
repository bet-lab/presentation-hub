<!-- 덱 목록의 표. 제목을 고르면 발표 화면이 새 창으로 열리고, 줄의 동작은 편집이다 -->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { resolve } from '$app/paths';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Table from '$hub-ui/ui/table/index.ts';
	import type { DeckListJson } from '../../../slices/deck-catalog/index.ts';
	import { canvasText } from './deck-list.ts';

	let { list }: { list: DeckListJson } = $props();

	const HEAD = 'h-row text-xs font-medium text-muted-foreground';
</script>

<Table.Root class="min-w-3xl table-fixed">
	<Table.Header>
		<Table.Row class="hover:bg-transparent">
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
			<Table.Row class="h-row">
				<Table.Cell class="whitespace-normal">
					<a
						href={resolve('/decks/[id]/present', { id: deck.id })}
						target="_blank"
						rel="noopener"
						title={deck.title}
						class="block truncate rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
					>
						{deck.title}
					</a>
					{#each deck.warnings as warning (warning.path + warning.rule)}
						<p class="mt-0.5 flex min-w-0 items-baseline gap-2 text-xs text-muted-foreground">
							<code class="shrink-0 font-mono text-warning">{warning.rule}</code>
							<span class="truncate" title={warning.message}>{warning.message}</span>
						</p>
					{/each}
				</Table.Cell>
				<Table.Cell class="truncate font-mono text-xs text-muted-foreground" title={deck.id}>{deck.id}</Table.Cell>
				<Table.Cell class="tabular-nums">{canvasText(deck.canvas)}</Table.Cell>
				<Table.Cell class="truncate font-mono text-xs" title={deck.theme}>{deck.theme}</Table.Cell>
				<Table.Cell>
					{#if deck.warnings.length > 0}
						<span class="inline-flex items-center gap-1 font-medium text-warning tabular-nums">
							<TriangleAlertIcon class="size-3.5" aria-hidden="true" />
							<span class="sr-only">경고</span>
							{deck.warnings.length}
						</span>
					{/if}
				</Table.Cell>
				<Table.Cell class="text-right">
					<Button variant="outline" size="sm" href={resolve('/(hub)/decks/[id]/edit', { id: deck.id })}>편집</Button>
				</Table.Cell>
			</Table.Row>
		{/each}
		{#each list.unreadable as deck (deck.id)}
			<Table.Row class="h-row">
				<Table.Cell>
					<span class="flex items-center gap-1.5 font-medium text-destructive">
						<CircleAlertIcon class="size-3.5 shrink-0" aria-hidden="true" />
						<span class="truncate">읽지 못했습니다</span>
					</span>
				</Table.Cell>
				<Table.Cell class="truncate font-mono text-xs text-muted-foreground" title={deck.id}>{deck.id}</Table.Cell>
				<Table.Cell colspan={4} class="whitespace-normal">
					{#each deck.errors as error (error.path + error.rule)}
						<p class="flex min-w-0 items-baseline gap-2 text-xs text-muted-foreground">
							<code class="shrink-0 font-mono text-destructive">{error.rule}</code>
							<span class="line-clamp-2" title={error.message}>{error.message}</span>
						</p>
					{/each}
				</Table.Cell>
			</Table.Row>
		{/each}
	</Table.Body>
</Table.Root>
