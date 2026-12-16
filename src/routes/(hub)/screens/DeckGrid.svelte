<!--
	덱 목록의 카드 격자. 카드의 그림은 그 덱의 첫 정지 자리다. 그림이나 제목을 고르면 발표 화면이 새 창으로 열린다.
	카드의 가장 좁은 폭은 theme.css 의 --spacing-card 이고, 폭이 늘면 열이 는다.
	카드는 떠 있는 상자가 아니라 1px 선으로 가른 칸이다. 그림은 편집기의 캔버스처럼 연회색 자리 위에 가는 테두리로 선다.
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

	const CARD = 'h-full gap-0 rounded-none py-0 ring-0';
	const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-ring';
</script>

<!-- 칸마다 오른쪽과 아래에 선을 긋고, 맨 오른쪽 열의 선은 본문의 끝 밖으로 한 칸 밀어 잘라 낸다 -->
<div class="overflow-hidden">
	<ul class="-mr-px grid grid-cols-[repeat(auto-fill,minmax(min(100%,var(--spacing-card)),1fr))]">
		{#each list.decks as deck (deck.id)}
			<li class="min-w-0 border-r border-b">
				<Card.Root class={CARD}>
					<a
						href={resolve('/decks/[id]/present', { id: deck.id })}
						target="_blank"
						rel="noopener"
						tabindex="-1"
						aria-hidden="true"
						class="block border-b bg-canvas p-pane"
					>
						<img
							src={thumbOf(deck.id, 0)}
							alt=""
							loading="lazy"
							class="aspect-video w-full object-cover ring-1 ring-stage-line"
						/>
					</a>
					<div class="flex min-w-0 flex-1 flex-col gap-1 px-pane py-2">
						<div class="flex min-w-0 items-center gap-2">
							<a
								href={resolve('/decks/[id]/present', { id: deck.id })}
								target="_blank"
								rel="noopener"
								title={deck.title}
								class={['-mx-1 min-w-0 flex-1 truncate rounded-xs px-1 font-medium underline-offset-4 hover:underline', FOCUS]}
							>
								{deck.title}
							</a>
							<Button variant="outline" size="sm" href={resolve('/(hub)/decks/[id]/edit', { id: deck.id })}>편집</Button>
						</div>
						<p class="flex min-w-0 items-center gap-2 text-2xs text-muted-foreground">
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
							<p class="flex min-w-0 items-baseline gap-2 text-2xs text-muted-foreground">
								<code class="shrink-0 font-mono text-warning">{warning.rule}</code>
								<span class="truncate" title={warning.message}>{warning.message}</span>
							</p>
						{/each}
					</div>
				</Card.Root>
			</li>
		{/each}
		{#each list.unreadable as deck (deck.id)}
			<li class="min-w-0 border-r border-b">
				<Card.Root class={CARD}>
					<!-- 그림이 없는 칸은 그림 자리의 바탕을 깔지 않고, 이웃 칸과 같은 높이에 선만 긋는다 -->
					<div class="border-b p-pane">
						<div class="flex aspect-video flex-col items-center justify-center gap-1.5 text-destructive">
							<CircleAlertIcon class="size-4" aria-hidden="true" />
							<p class="font-medium">읽지 못했습니다</p>
						</div>
					</div>
					<div class="flex min-w-0 flex-1 flex-col gap-1 px-pane py-2">
						<p class="flex h-6 items-center truncate font-mono text-2xs text-muted-foreground" title={deck.id}>{deck.id}</p>
						{#each deck.errors as error (error.path + error.rule)}
							<p class="flex min-w-0 items-baseline gap-2 text-2xs text-muted-foreground">
								<code class="shrink-0 font-mono text-destructive">{error.rule}</code>
								<span class="line-clamp-2 text-balance" title={error.message}>{error.message}</span>
							</p>
						{/each}
					</div>
				</Card.Root>
			</li>
		{/each}
	</ul>
</div>
