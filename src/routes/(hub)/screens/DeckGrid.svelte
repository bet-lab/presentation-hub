<!--
	덱 목록의 카드 격자. 카드의 그림은 그 덱의 첫 정지 자리다. 그림이나 제목을 고르면 발표 화면이 새 창으로 열린다.
	카드의 가장 좁은 폭은 theme.css 의 --spacing-card 이고, 폭이 늘면 열이 는다.
	카드는 직각이고 가는 선으로 닫는다. 그림 아래에 제목 줄과 값 줄을 둔다.
-->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { resolve } from '$app/paths';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Card from '$hub-ui/ui/card/index.ts';
	import type { DeckListJson } from '../../../slices/deck-catalog/index.ts';
	import { canvasText, thumbOf } from './deck-list.ts';

	let { list }: { list: DeckListJson } = $props();

	const CARD = 'h-full gap-0 py-0 text-sm ring-border';
</script>

<ul class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,var(--spacing-card)),1fr))] gap-3">
	{#each list.decks as deck (deck.id)}
		<li class="min-w-0">
			<Card.Root class={CARD}>
				<a
					href={resolve('/decks/[id]/present', { id: deck.id })}
					target="_blank"
					rel="noopener"
					tabindex="-1"
					aria-hidden="true"
					class="block aspect-video overflow-hidden border-b bg-muted"
				>
					<img src={thumbOf(deck.id, 0)} alt="" loading="lazy" class="size-full object-cover" />
				</a>
				<div class="flex min-w-0 flex-1 flex-col gap-1 p-pane">
					<div class="flex min-w-0 items-center gap-2">
						<a
							href={resolve('/decks/[id]/present', { id: deck.id })}
							target="_blank"
							rel="noopener"
							title={deck.title}
							class="min-w-0 flex-1 truncate font-medium underline-offset-4 hover:underline"
						>
							{deck.title}
						</a>
						<Button variant="outline" size="xs" class="border-input" href={resolve('/(hub)/decks/[id]/edit', { id: deck.id })}>편집</Button>
					</div>
					<p class="flex min-w-0 items-center gap-2 font-mono text-xs text-muted-foreground">
						<span class="truncate" title={deck.id}>{deck.id}</span>
						<span class="shrink-0 tabular-nums">{canvasText(deck.canvas)}</span>
						<span class="shrink-0">{deck.theme}</span>
						{#if deck.warnings.length > 0}
							<span class="ml-auto inline-flex h-5 shrink-0 items-center gap-1 bg-warning px-1.5 font-medium text-warning-foreground tabular-nums">
								<TriangleAlertIcon class="size-3" aria-hidden="true" />
								<span class="sr-only">경고</span>
								{deck.warnings.length}
							</span>
						{/if}
					</p>
					{#each deck.warnings as warning (warning.path + warning.rule)}
						<p class="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
							<code class="shrink-0 bg-warning px-1 font-mono text-2xs font-medium text-warning-foreground">{warning.rule}</code>
							<span class="truncate" title={warning.message}>{warning.message}</span>
						</p>
					{/each}
				</div>
			</Card.Root>
		</li>
	{/each}
	{#each list.unreadable as deck (deck.id)}
		<li class="min-w-0">
			<Card.Root class={CARD}>
				<div class="flex aspect-video flex-col items-center justify-center gap-2 border-b text-destructive">
					<CircleAlertIcon class="size-5" aria-hidden="true" />
					<p class="font-medium">읽지 못했습니다</p>
				</div>
				<div class="flex min-w-0 flex-1 flex-col gap-1 p-pane">
					<p class="truncate font-mono text-xs text-muted-foreground" title={deck.id}>{deck.id}</p>
					{#each deck.errors as error (error.path + error.rule)}
						<p class="flex min-w-0 items-baseline gap-2 text-xs text-muted-foreground">
							<code class="shrink-0 font-mono font-medium text-destructive">{error.rule}</code>
							<span class="line-clamp-2 text-balance" title={error.message}>{error.message}</span>
						</p>
					{/each}
				</div>
			</Card.Root>
		</li>
	{/each}
</ul>
