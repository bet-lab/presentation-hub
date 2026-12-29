<!--
	그림과 선택 단추를 따로 유지한다. 한 카드의 빌드 실패나 그림 교체가 이웃 카드의 그림·초점에 닿지 않는다.
	찾기에 맞지 않는 카드는 감추기만 한다. 지웠다 다시 그리면 받은 그림을 또 받는다.
	격자는 Tab 한 번으로 지난다. 안에서는 방향키와 Home·End 로 초점만 옮기고, Enter 나 Space 로 고른다.
-->
<script lang="ts">
	import CirclePlayIcon from '@lucide/svelte/icons/circle-play';
	import type { Snippet } from 'svelte';
	import type { ScreenErrorJson, ScreenSceneJson } from './catalog.wire.ts';
	import { createPictureQueue } from './scene-pictures.client.ts';
	import { cardAfter, scrollToCard } from './card-keys.client.ts';
	import { sceneFamilies } from './compare.client.ts';
	import BuildErrors from './BuildErrors.svelte';
	import ScenePicture from './ScenePicture.svelte';

	let { id, gridOnly, usage, scenes, found, current, large, playable, wanted, expanded, errors, choose, thumbnailUrl, interactive, picturesEnabled, empty }: {
		id: string;
		gridOnly: boolean;
		usage?: ReadonlyMap<string, readonly { name: string }[]>;
		scenes: ScreenSceneJson[];
		current: ScreenSceneJson;
		/** 찾은 장면을 보일 차례로 */
		found: ScreenSceneJson[];
		/** 찾는 글과 범위. 바뀌면 목록의 자리를 다시 잡는다 */
		wanted: string;
		large: boolean;
		playable: ReadonlySet<string>;
		expanded: boolean;
		errors: ScreenErrorJson[];
		choose: (id: string) => void;
		thumbnailUrl: (id: string) => string;
		interactive: boolean;
		picturesEnabled: boolean;
		/** 찾은 장면이 없을 때 */
		empty: Snippet;
	} = $props();

	const watchPicture = createPictureQueue();
	const shown = $derived(new Set(found.map((scene) => scene.id)));
	const groups = $derived(sceneFamilies([...found, ...scenes.filter((scene) => !shown.has(scene.id))]));
	const matches = (scene: ScreenSceneJson) => shown.has(scene.id);

	let list: HTMLElement | undefined = $state();
	let focused = $state<string>();
	/** Tab 이 서는 카드 하나. 마지막에 초점이 있던 카드이고, 없으면 고른 장면, 그것도 감췄으면 보이는 첫 카드다 */
	const stop = $derived([focused, current.id].find((id) => id !== undefined && shown.has(id)) ?? found[0]?.id);

	// 처음 열 때, 밖에서 다른 장면을 고를 때, 찾는 글이 바뀔 때 고른 카드를 보인다. 목록 창만 움직이고 화면은 두며, 세대만 바뀌면 그대로 둔다.
	const chosen = $derived(current.id);
	$effect(() => {
		void wanted;
		void large;
		if (!list || !expanded) return;
		const card = list.querySelector(`[data-scene-id="${CSS.escape(chosen)}"]:not([hidden] *)`);
		if (card) list.scrollTop += scrollToCard(list.getBoundingClientRect(), card.getBoundingClientRect());
		else list.scrollTop = 0;
	});

	/** 미리보기를 닫으면 검색 결과 안에서 지금 보던 카드로 돌아간다. */
	export function focusCurrent() {
		const id = shown.has(current.id) ? current.id : found[0]?.id;
		if (!id) return;
		list?.querySelector<HTMLElement>(`[data-scene-id="${CSS.escape(id)}"]`)?.focus();
	}

	function navigate(event: KeyboardEvent) {
		if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing || !(event.currentTarget instanceof HTMLElement)) return;
		const cards = [...list?.querySelectorAll<HTMLElement>('[data-scene-id]:not([hidden] *)') ?? []];
		const to = cardAfter(event.key, cards.indexOf(event.currentTarget), cards.map((card) => card.getBoundingClientRect()));
		if (to === null) return;
		event.preventDefault();
		cards[to]?.focus();
	}

	/** 누른 카드에 초점을 둔다. Safari 는 누른 단추에 초점을 옮기지 않는다. */
	function pick(event: MouseEvent, id: string) {
		if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus({ preventScroll: true });
		choose(id);
	}
</script>

{#if !found.length && expanded}<div class="flex flex-col items-start gap-2 p-pane text-sm text-balance">{@render empty()}</div>{/if}
<ul
	bind:this={list} {id} hidden={!expanded} aria-label="컴포넌트 목록"
	class={['grid max-h-[60svh] auto-rows-max content-start items-start gap-1.5 overflow-y-auto px-page py-pane md:max-h-none md:min-h-0 md:flex-1 md:gap-pane md:px-pane',
		gridOnly ? ['catalog-grid', large && 'large'] : large ? 'grid-cols-2 sm:max-md:grid-cols-3 md:max-lg:landscape:grid-cols-1' :
			'grid-cols-3 sm:grid-cols-4 md:grid-cols-2 md:max-lg:portrait:grid-cols-[repeat(auto-fill,minmax(calc(var(--spacing)*30),1fr))] lg:grid-cols-3 2xl:grid-cols-4']}
>
	{#each groups as [key, family] (key)}
		{@const members = family.filter(matches).length}
		{@const singleError = members === 1 && errors.some((error) => family.some((scene) => scene.id === error.scene && matches(scene)))}
		<!-- 목록만 스크롤한다. 묶음도 스크롤 영역이면 WebKit이 소수점 폭과 높이를 잘라 카드가 가려진 것으로 센다. -->
		<li
			data-family={key} data-group={members > 1 || singleError || undefined} hidden={!members}
			class={['grid min-w-0 overflow-clip rounded-md border',
				members > 1 ? 'gap-1.5 border-selected/40 bg-selected/10 p-1.5' : 'gap-px bg-background',
				large && (singleError || members > 1) ? 'col-span-2 grid-cols-2 md:max-lg:landscape:col-span-1 md:max-lg:landscape:grid-cols-1' :
				singleError || members > 2 ? 'col-span-3 grid-cols-3 md:max-lg:landscape:col-span-2 md:max-lg:landscape:grid-cols-2' : members === 2 && 'col-span-2 grid-cols-2']}
		>
			{#if members > 1}
				<div class="col-span-full flex min-w-0 items-center gap-2 px-1 py-0.5 text-2xs font-semibold text-selected">
					<span class="truncate">{family.find((scene) => !scene.variantOf)?.name ?? key}</span>
					<span class="ml-auto shrink-0 rounded-sm bg-background px-1.5 py-0.5">버전 {members}개</span>
				</div>
			{/if}
			{#each family as scene (scene.id)}
				{@const src = thumbnailUrl(scene.id)}
				{@const failures = errors.filter((error) => error.scene === scene.id)}
				{@const variant = scene.variantOf !== null}
				{@const descriptionId = `${id}-picture-${scene.id}`}
				{@const diagnostic = failures.length ? `${id}-error-${scene.id}` : undefined}
				<div class="contents" hidden={!matches(scene)}>
					<button
						type="button"
						data-testid="scene-item" data-scene-id={scene.id}
						disabled={!interactive}
						tabindex={scene.id === stop ? 0 : -1}
						onfocus={() => (focused = scene.id)}
						onkeydown={navigate}
						aria-pressed={scene.id === current.id}
						aria-describedby={diagnostic ? `${descriptionId} ${diagnostic}` : descriptionId}
						title={`${scene.name} · ${scene.id}`}
						class="grid w-full min-w-0 grid-cols-1 content-start gap-1 rounded-md bg-background px-1.5 py-1.5 text-left ring-1 ring-border outline-none hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-ring aria-pressed:bg-accent aria-pressed:text-accent-foreground aria-pressed:ring-2 aria-pressed:ring-selected aria-pressed:ring-inset"
						onclick={(event) => pick(event, scene.id)}
					>
						{#key src}
							<ScenePicture src={picturesEnabled ? src : undefined} none={scene.previewError !== null} {descriptionId} {watchPicture} />
						{/key}
						<span class="flex min-w-0 items-center gap-1">
							<span class="truncate font-medium">{scene.name}</span>
							{#if playable.has(scene.id)}
								<span class="ml-auto shrink-0 text-muted-foreground" title="재생 가능">
									<CirclePlayIcon class="size-3.5" aria-hidden="true" /><span class="sr-only">재생 가능</span>
								</span>
							{/if}
						</span>
						{#if gridOnly && usage}
							<span class="truncate text-2xs text-muted-foreground" title={usage.get(scene.id)?.map((deck) => deck.name).join(', ')}>
								{usage.has(scene.id) ? `덱 ${usage.get(scene.id)?.length}개에서 사용` : '사용하지 않음'}
							</span>
						{/if}
						<code class="sr-only" data-scene-key>{scene.id}</code>
						{#if failures.length}
							<span class="text-3xs text-destructive">빌드 오류</span>
						{:else if scene.previewError}
							<span class="text-3xs text-destructive">{variant ? '단독 미리보기 오류' : '미리보기 오류'}</span>
						{:else if variant || family.length > 1}
							<span class="text-3xs text-muted-foreground">{variant ? '변형' : '원본'}</span>
						{/if}
					</button>
					{#if failures.length}
						<!-- 짧은 상태는 카드에 둔다. 긴 경로와 소스 줄은 단독 카드 옆 또는 묶음 아랫줄에서 읽는다. -->
						<div id={diagnostic} class={['order-last min-w-0', singleError && !large ? 'col-span-2' : 'col-span-full']}>
							<BuildErrors errors={failures} compact />
						</div>
					{/if}
				</div>
			{/each}
		</li>
	{/each}
</ul>

<style>
	.catalog-grid {
		container-type: inline-size;
		flex: 1;
		min-height: 0;
		max-height: none;
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 11rem), 1fr));
	}
	@media (width < 40rem) {
		.catalog-grid:not(.large) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
	}
	.catalog-grid.large {
		grid-template-columns: repeat(auto-fill, minmax(min(100%, 18rem), 1fr));
	}
	@container (width < 35rem) {
		.catalog-grid > li[data-group] { grid-column: 1 / -1; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); }
	}
	@container (width < 37rem) {
		.catalog-grid.large > li[data-group] { grid-column: 1 / -1; grid-template-columns: 1fr; }
	}
</style>
