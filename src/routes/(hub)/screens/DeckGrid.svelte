<!--
	덱 목록의 카드 격자. 카드의 그림은 그 덱의 첫 정지 자리다. 그림이나 제목을 고르면 발표 화면이 새 창으로 열린다.
	카드의 가장 좁은 폭은 theme.css 의 --spacing-card 이고, 폭이 늘면 열이 는다.
	카드는 본문 판 위에 낮은 그림자로 뜨고, 가리키면 그림자가 한 단 깊어진다.
-->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { resolve } from '$app/paths';
	import { cn } from '$hub-ui/cn.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Card from '$hub-ui/ui/card/index.ts';
	import type { DeckListJson } from '../../../slices/deck-catalog/index.ts';
	import { canvasText, thumbOf } from './deck-list.ts';
	import { FOCUS } from './surface.ts';

	let { list }: { list: DeckListJson } = $props();

	const CARD = 'h-full gap-0 rounded-xl py-0 ring-foreground/8 transition-shadow duration-200';
</script>

<ul class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,var(--spacing-card)),1fr))] gap-4">
	{#each list.decks as deck (deck.id)}
		<li class="min-w-0">
			<Card.Root class={cn(CARD, 'hover:shadow-md')}>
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
				<div class="flex min-w-0 flex-1 flex-col gap-1 px-pane pt-2.5 pb-3">
					<div class="flex min-w-0 items-center gap-2">
						<a
							href={resolve('/decks/[id]/present', { id: deck.id })}
							target="_blank"
							rel="noopener"
							title={deck.title}
							class={cn('min-w-0 flex-1 truncate rounded-sm text-base font-semibold underline-offset-4 hover:underline', FOCUS)}
						>
							{deck.title}
						</a>
						<Button variant="outline" size="sm" href={resolve('/(hub)/decks/[id]/edit', { id: deck.id })}>편집</Button>
					</div>
					<p class="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
						<span class="truncate font-mono" title={deck.id}>{deck.id}</span>
						<span class="shrink-0 tabular-nums">{canvasText(deck.canvas)}</span>
						<span class="shrink-0 font-mono">{deck.theme}</span>
						{#if deck.warnings.length > 0}
							<span class="ml-auto inline-flex shrink-0 items-center gap-1 font-medium text-warning tabular-nums">
								<TriangleAlertIcon class="size-3.5" aria-hidden="true" />
								<span class="sr-only">경고</span>
								{deck.warnings.length}
							</span>
						{/if}
					</p>
					{#each deck.warnings as warning (warning.path + warning.rule)}
						<p class="flex min-w-0 items-baseline gap-2 text-xs text-muted-foreground">
							<code class="shrink-0 font-mono text-warning">{warning.rule}</code>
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
				<div class="flex aspect-video flex-col items-center justify-center gap-2 border-b bg-muted text-destructive">
					<CircleAlertIcon class="size-5" aria-hidden="true" />
					<p class="font-medium">읽지 못했습니다</p>
				</div>
				<div class="flex min-w-0 flex-1 flex-col gap-1 px-pane pt-2.5 pb-3">
					<p class="truncate font-mono text-xs text-muted-foreground" title={deck.id}>{deck.id}</p>
					{#each deck.errors as error (error.path + error.rule)}
						<p class="flex min-w-0 items-baseline gap-2 text-xs text-muted-foreground">
							<code class="shrink-0 font-mono text-destructive">{error.rule}</code>
							<span class="line-clamp-2 text-balance" title={error.message}>{error.message}</span>
						</p>
					{/each}
				</div>
			</Card.Root>
		</li>
	{/each}
</ul>
