<!--
	덱 목록의 카드 격자. 카드는 뜬 상자가 아니라 1px 선으로 가른 칸이고, 가장 좁은 폭은 theme.css 의 --spacing-card 이며 폭이 늘면
	열이 는다. 카드 위쪽은 그림 자리(캔버스 바탕 위의 16:9 무대 틀)이고 덱 id 로 찾는다(data-deck-picture). 그림 자리와 제목을
	고르면 발표 화면이 새 창으로 열린다. 그림 자리를 덮는 링크는 키보드와 읽기 프로그램에서 빠져, 카드마다 제목 링크 하나만 보인다.
	읽지 못한 덱의 카드는 지어낸 값 없이 id 와 읽은 쪽이 돌려준 규칙 이름·글만 보이고, 발표 링크가 없다.
	그림 자리는 그 덱의 첫 정지 자리를 살아 있는 플레이어로 그린다(CardPicture). 플레이어 문서는 무거우므로 그림 자리가 화면에 보이는
	카드만, 한도(playerLimit)까지만 자리를 받아 띄운다. 자리를 가진 보이는 카드는 자리를 지키고, 보이지 않게 된 카드(화면 밖, 걸러짐,
	표로 바꿈)는 자리를 잃어 플레이어를 걷는다. 자리는 card-picture.wire.ts 의 seatCards 가 정한다.
-->
<script lang="ts">
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { onDestroy, untrack } from 'svelte';
	import CardPicture from './CardPicture.svelte';
	import { seatCards } from './card-picture.wire.ts';
	import { createCardSight } from './card-sight.client.ts';
	import IssueLines from './IssueLines.svelte';
	import { canvasText, deckName, type DeckListJson } from './list.wire.ts';

	let {
		list,
		presentUrl,
		cardUrl,
		playerLimit,
		generation,
		covered
	}: {
		list: DeckListJson;
		presentUrl: (id: string) => string;
		/** 덱 카드의 문서(캡처 모드의 플레이어 문서) 주소 */
		cardUrl: (id: string) => string;
		/** 한 번에 띄우는 플레이어의 수 */
		playerLimit: number;
		/** 지금 세대의 id. 바뀌면 자리를 가진 플레이어가 새 세대의 문서를 띄운다 */
		generation: string | null;
		/** 화면 위에 붙어 있는 줄들이 가리는 높이(px). 그 아래만 보이는 것으로 친다 */
		covered: () => number;
	} = $props();

	/** 그림 자리가 보이는 카드의 id */
	let visible = $state<ReadonlySet<string>>(new Set());
	/** 플레이어를 띄울 자리를 가진 카드의 id */
	let seated = $state<string[]>([]);

	const sight = createCardSight({
		observer: (callback, init) => new IntersectionObserver(callback, init),
		covered: () => covered(),
		changed: (next) => {
			visible = next;
		}
	});
	onDestroy(() => sight.stop());

	// 보이는 카드, 그린 목록(거른 뒤), 한도가 바뀌면 자리를 다시 준다. 앞 자리는 읽기만 하고 따라가지 않는다
	$effect(() => {
		const next = seatCards({ list, visible, seated: untrack(() => seated), limit: playerLimit });
		seated = next;
	});

	const LINK = 'rounded-xs outline-none focus-visible:ring-2 focus-visible:ring-ring';
</script>

<!-- 칸마다 오른쪽과 아래에 선을 긋고, 맨 오른쪽 열의 선은 본문의 끝 밖으로 한 칸 밀어 잘라 낸다 -->
<div class="overflow-hidden">
	<ul class="-mr-px grid grid-cols-[repeat(auto-fill,minmax(min(100%,var(--spacing-card)),1fr))]" aria-label="덱">
		{#each list.decks as deck (deck.id)}
			{@const name = deckName(deck)}
			<li class="flex min-w-0 flex-col border-r border-b" data-testid="deck-card" data-deck-id={deck.id}>
				<div class="relative border-b bg-canvas p-pane" data-deck-picture={deck.id} {@attach sight.watch(deck.id)}>
					<CardPicture title={name} src={cardUrl(deck.id)} canvas={deck.canvas} segmentCount={deck.segmentCount} seated={seated.includes(deck.id)} {generation} />
					<a href={presentUrl(deck.id)} target="_blank" rel="external noopener" tabindex="-1" aria-hidden="true" class="absolute inset-0"></a>
				</div>
				<div class="flex min-w-0 flex-col gap-1 px-pane py-2">
					<div class="flex min-w-0 items-center gap-2">
						<a
							href={presentUrl(deck.id)}
							target="_blank"
							rel="external noopener"
							title={name}
							class={['-mx-1 min-w-0 flex-1 truncate px-1 font-medium underline-offset-4 hover:underline', LINK]}
							data-testid="deck-present">{name}</a
						>
						{#if deck.warnings.length > 0}
							<span class="inline-flex shrink-0 items-center gap-1 text-2xs font-medium text-warning tabular-nums" data-testid="deck-warning-count">
								<TriangleAlertIcon class="size-3.5" aria-hidden="true" />
								<span class="sr-only">경고</span>
								{deck.warnings.length}
							</span>
						{/if}
					</div>
					<p class="truncate font-mono text-2xs text-muted-foreground" title={deck.id}>{deck.id}</p>
					<p class="flex min-w-0 flex-wrap items-center gap-x-3 text-2xs text-muted-foreground">
						<span class="tabular-nums">{canvasText(deck.canvas)}</span>
						<span class="min-w-0 truncate font-mono" title={deck.theme}>{deck.theme}</span>
						<span class="tabular-nums">구간 {deck.segmentCount}개</span>
					</p>
					{#if deck.warnings.length > 0}
						<IssueLines issues={deck.warnings} tone="warning" />
					{/if}
				</div>
			</li>
		{/each}
		{#each list.unreadable as deck (deck.id)}
			<li class="flex min-w-0 flex-col border-r border-b" data-testid="deck-card" data-deck-id={deck.id} data-unreadable="">
				<!-- 그림이 없는 칸은 그림 자리의 바탕을 깔지 않고, 이웃 칸과 같은 높이에 선만 긋는다 -->
				<div class="border-b p-pane">
					<div class="flex aspect-video flex-col items-center justify-center gap-1.5 text-destructive">
						<CircleAlertIcon class="size-4" aria-hidden="true" />
						<p class="font-medium">읽지 못했습니다</p>
					</div>
				</div>
				<div class="flex min-w-0 flex-col gap-1 px-pane py-2">
					<p class="truncate font-mono text-2xs text-muted-foreground" title={deck.id}>{deck.id}</p>
					<IssueLines issues={deck.errors} tone="destructive" />
				</div>
			</li>
		{/each}
	</ul>
</div>
