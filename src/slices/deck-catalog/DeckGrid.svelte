<!--
	덱 목록의 카드 격자. 카드는 뜬 상자가 아니라 1px 선으로 가른 칸이고, 가장 좁은 폭은 theme.css 의 --spacing-card 이며 폭이 늘면
	열이 는다. 카드 위쪽은 그림 자리(캔버스 바탕 위의 16:9 무대 틀)이고 덱 id 로 찾는다(data-deck-picture). 그림 자리와 제목을
	고르면 편집 화면이 열린다. 제목은 카드의 폭을 다 쓰고 두 줄까지 보인다. id 와 모든 덱이 같은 값은 카드에 적지 않고 제목의 도움말과 표에 둔다. 그림 자리를 덮는 링크는 키보드와 읽기 프로그램에서 빠져, 카드마다 제목 링크 하나만 보인다.
	읽지 못한 덱의 카드는 지어낸 값 없이 id 와 읽은 쪽이 돌려준 규칙 이름·글만 보이고, 발표 링크가 없다.
	그림 자리가 처음 보이면 덱의 첫 정지 자리를 청한다. 덱의 입력이 바뀌면 그림만 교체하고 제목의 초점은 지킨다.
-->
<script lang="ts">
	import { resolve } from '$app/paths';
	import Pencil from '@lucide/svelte/icons/pencil';
	import AtSignIcon from '@lucide/svelte/icons/at-sign';
	import CircleAlertIcon from '@lucide/svelte/icons/circle-alert';
	import TriangleAlertIcon from '@lucide/svelte/icons/triangle-alert';
	import { onDestroy } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import CardPicture from './CardPicture.svelte';
	import { createCardSight } from './card-sight.client.ts';
	import DeckEditLink from './DeckEditLink.svelte';
	import DeckActions from './DeckActions.svelte';
	import FinalsLink from './FinalsLink.svelte';
	import BakeStatus from './BakeStatus.svelte';
	import EditedAt from './EditedAt.svelte';
	import IssueLines from './IssueLines.svelte';
	import { canvasText, deckName, shownBake, type DeckListJson } from './list.wire.ts';

	let {
		list,
		editUrl, presentUrl, workspace, finalsOf, cite, requestExport, duplicate, rename, keep, remove,
		themeName,
		thumbnailUrl,
		covered
	}: {
		list: DeckListJson;
		editUrl: (id: string) => string;
		presentUrl: (id: string) => string;
		workspace?: string;
		/** 덱에서 보관한 최종본의 수 */
		finalsOf: (id: string) => number;
		cite(id: string, name: string): void;
		requestExport: (id: string, opener: HTMLElement) => void;
		duplicate?: (id: string, name: string, opener: HTMLElement) => void;
		rename?: (id: string, name: string, etag: string, opener: HTMLElement) => void;
		keep?: (id: string, title: string, opener: HTMLElement) => void;
		remove?: (id: string, name: string, etag: string, menu: HTMLElement) => void;
		/** 테마 화면이 부르는 이름. 아직 모르면 빈 글이다 */
		themeName: (id: string) => string;
		thumbnailUrl: (id: string, input: string | undefined, turn: number) => string;
		/** 화면 위에 붙어 있는 줄들이 가리는 높이(px). 그 아래만 보이는 것으로 친다 */
		covered: () => number;
	} = $props();

	/** 그림 자리가 보이는 카드의 id */
	let visible = $state<ReadonlySet<string>>(new Set());

	const sight = createCardSight({
		observer: (callback, init) => new IntersectionObserver(callback, init),
		covered: () => covered(),
		changed: (next) => {
			visible = next;
		}
	});
	onDestroy(() => sight.stop());
</script>

<!-- 칸마다 오른쪽과 아래에 선을 긋고, 맨 오른쪽 열의 선은 본문의 끝 밖으로 한 칸 밀어 잘라 낸다 -->
<div class="overflow-hidden">
	<ul class="-mr-px grid grid-cols-[repeat(auto-fill,minmax(min(100%,var(--spacing-card)),1fr))]" aria-label="덱">
		{#each list.decks as deck (deck.id)}
			{@const name = deckName(deck)}
			{@const bake = shownBake(deck)}
			<li class="group/deck relative flex min-w-0 flex-col border-r border-b" data-testid="deck-card" data-deck-id={deck.id}>
				<div class="relative border-b bg-canvas p-pane" data-deck-picture={deck.id} {@attach sight.watch(deck.id)}>
					<CardPicture
						url={(turn) => thumbnailUrl(deck.id, deck.bake?.input, turn)}
						generation={list.generation}
						empty={deck.segmentCount === 0}
						visible={visible.has(deck.id)}
					/>
					<DeckEditLink {deck} {workspace} picture />
				</div>
				<div class="relative flex min-w-0 flex-1 flex-col gap-1 px-pane py-2">
					<div class="flex min-w-0 items-start gap-2">
						<DeckEditLink {deck} {workspace} hint={`${name}\nid ${deck.id} · ${canvasText(deck.canvas)}`} />
						{#if duplicate}
							<a class="touch-target grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-selected"
								href={workspace === undefined ? resolve('/(hub)/(live)/decks/[id]/edit?panel=deck&rename=1', { id: deck.id })
									: resolve('/(hub)/w/[name]/decks/[id]/edit?panel=deck&rename=1', { name: workspace, id: deck.id })}
								title="덱 제목 변경" aria-label={name + ' 덱 제목 변경'} data-rename-deck={deck.id}><Pencil class="size-3.5" aria-hidden="true" /></a>
						{/if}
						{#if deck.warnings.length > 0}
							<span class="inline-flex h-lh shrink-0 items-center gap-1 text-2xs font-medium text-warning tabular-nums" data-testid="deck-warning-count">
								<TriangleAlertIcon class="size-3.5" aria-hidden="true" />
								<span class="sr-only">경고</span>
								{deck.warnings.length}
							</span>
						{/if}
					</div>
					<div class="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1 text-2xs text-muted-foreground">
						{#if bake}<BakeStatus id={deck.id} {workspace} {name} {bake} card />{/if}
						<p class="h-lh min-w-16 flex-1 truncate" title={themeName(deck.theme)}><span class="sr-only">테마</span> {themeName(deck.theme) || '\u00a0'}</p>
						{#if deck.edited !== undefined}<EditedAt at={deck.edited} />{/if}
					</div>
					{#if deck.warnings.length > 0}
						<IssueLines issues={deck.warnings} tone="warning" />
					{/if}
					<!-- 제목이 한 줄인 카드와 두 줄인 카드가 한 줄에 서도 단추의 자리는 같다 -->
					<div class="mt-auto flex min-w-0 items-center gap-2">
						<p class={['flex min-w-0 flex-1 items-center gap-x-3 text-2xs text-muted-foreground', deck.excluded && 'flex-wrap']}>
							<span class="shrink-0 tabular-nums">{#if deck.excluded}발표 {deck.segmentCount}장 · {deck.excluded}장 제외{:else}슬라이드 {deck.segmentCount}장{/if}</span>
							{#if deck.canvas.h !== 720}<span class="shrink-0 tabular-nums">{canvasText(deck.canvas)}</span>{/if}
							<FinalsLink id={deck.id} count={finalsOf(deck.id)} />
						</p>
						<DeckActions {workspace} id={deck.id} tag={deck.tag} {name} empty={deck.segmentCount === 0} {editUrl} {presentUrl} {cite} {requestExport} {duplicate} {rename} {keep} {remove} />
					</div>
				</div>
				<!--
					에이전트용 주소를 복사한다. 편집 화면의 슬라이드 목록과 같이 그림의 오른쪽 위 구석에 얹고, 카드를 가리킬 때만 보이며, 바탕 없이 그림의
					색만 바뀐다. 어두운 그림 위에서도 보이게 바탕색을 두른다. 가리킬 수 없는 화면과 표에서는 메뉴의 같은 항목을 쓴다.
				-->
				<Button variant="ghost" size="icon-sm" aria-label={name + ' 에이전트용 주소 복사'} title="에이전트용 주소 복사" data-cite onclick={() => cite(deck.id, name)}
					class="absolute top-[calc(var(--spacing-pane)+0.25rem)] right-[calc(var(--spacing-pane)+0.25rem)] text-muted-foreground opacity-0 group-hover/deck:opacity-100
					hover:bg-transparent focus-visible:opacity-100 dark:hover:bg-transparent [@media(hover:none)]:hidden
					[&_svg]:[filter:drop-shadow(0_0_1px_var(--background))_drop-shadow(0_0_1px_var(--background))_drop-shadow(0_0_2px_var(--background))]"><AtSignIcon aria-hidden="true" /></Button>
			</li>
		{/each}
		{#each list.unreadable as deck (deck.id)}
			<li class="flex min-w-0 flex-col border-r border-b" data-testid="deck-card" data-deck-id={deck.id} data-unreadable="">
				<!-- 그림이 없는 칸은 그림 자리의 바탕을 깔지 않고, 이웃 칸과 같은 높이에 선만 긋는다 -->
				<div class="border-b p-pane">
					<div class="flex aspect-video flex-col items-center justify-center gap-1.5 text-destructive">
						<CircleAlertIcon class="size-4" aria-hidden="true" />
						<p class="font-medium">덱을 불러오지 못했습니다.</p>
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
