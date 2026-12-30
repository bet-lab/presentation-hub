<!-- 같은 입력을 받는 장면만 나란히 그린다. 선택이 바뀌면 단독 보기와 재생을 끝낸다. -->
<script lang="ts">
	import { onDestroy, tick, untrack, type Snippet } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { SceneScreenJson, SceneView, ScreenSceneJson } from './catalog.wire.ts';
	import type { DeckChoices } from './deck-choices.svelte.ts';
	import type { DeckChoice } from './deck-choices.wire.ts';
	import { CANVASES, chosenRatio, chosenTheme, RATIO_VIEW, THEME_VIEW } from './preview-look.values.ts';
	import PreviewLook from './PreviewLook.svelte';
	import type { SceneRequestSlot } from './request-slot.client.ts';
	import type { PreviewStatus } from './preview.client.ts';
	import { previewScenes } from './compare.client.ts';
	import { playPlan, startPlay } from './play.client.ts';
	import ScenePlayer from './ScenePlayer.svelte';
	import SceneProgress from './SceneProgress.svelte';

	let { generation, current, view, deck, decks, themeNames, choose, request, onPreview, tools }: {
		generation: NonNullable<SceneScreenJson['generation']>;
		current: ScreenSceneJson;
		/** 미리보기의 테마와 화면비를 주소에서 읽고 바꾼다 */
		view: SceneView;
		/** 넣을 덱. 테마와 화면비를 고르지 않았으면 그 덱의 것으로 그린다 */
		deck: DeckChoice | undefined;
		decks: DeckChoices;
		/** 테마의 이름을 읽을 주소 */
		themeNames: string;
		choose: (id: string) => void;
		request: SceneRequestSlot;
		onPreview: () => void;
		/** 제목 줄 오른쪽 끝의 조작부 */
		tools: Snippet;
	} = $props();

	// 번호 링크에서 도착한 진행도와 비교/단독 선택은 처음 보일 때만 적용한다.
	let solo = $state(untrack(() => view.get('request') !== null && view.get('solo') === '1'));
	let progress = $state(untrack(() => {
		const value = view.get('request') ? Number(view.get('progress')) : 0;
		return value >= 0 && value <= 1 ? value : 0;
	}));
	let pointing = $state(false);
	let firstStatus = $state<PreviewStatus>('loading');
	let secondStatus = $state<PreviewStatus>('loading');
	const comparison = $derived(previewScenes(generation.scenes, current, solo));
	// 원본을 따로 기억한다. 변형만 바꿔 고를 때 원본의 무대를 다시 올리지 않는다.
	const first = $derived(comparison.first);
	const shown = $derived(comparison.second ?? first);
	const statuses = $derived(comparison.second ? [firstStatus, secondStatus] : [firstStatus]);
	let playing = $state.raw<{ stop: () => void } | null>(null);
	const comparisonText = $derived(
		statuses.some((status) => status === 'failed' || status === 'noticed') ? '비교 일시 중단'
			: playing ? '원본과 함께 재생' : statuses.every((status) => status === 'ready') ? '원본과 같은 내용으로 비교' : '비교 준비 중'
	);
	const original = $derived(generation.scenes.find((item) => item.id === current.variantOf));
	const theme = $derived(chosenTheme(generation.themes, view.get(THEME_VIEW), deck?.theme));
	const ratio = $derived(chosenRatio(view.get(RATIO_VIEW), deck?.ratio));
	const usual = $derived({ theme: chosenTheme(generation.themes, null, deck?.theme), ratio: chosenRatio(null, deck?.ratio) });
	const look = $derived({ theme, canvas: CANVASES[ratio] });
	let heading = $state<HTMLElement | null>(null);

	// 미리보기 입력이 없으면 무대를 올리지 않으므로 기다릴 응답도 없다.
	$effect(() => {
		if (first.previewError !== null) onPreview();
	});

	function stopPlay() {
		playing?.stop();
		playing = null;
	}
	onDestroy(stopPlay);

	/** 지금 자리에서 마지막 멈춤점까지 이어서 보인다. 끝에 있으면 처음부터 다시 보인다. */
	function play({ beats, beatDur }: ScreenSceneJson) {
		const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
		playing = startPlay(playPlan({ from: progress, beats: beats ?? [], beatDur, still }), {
			ready: () => !statuses.includes('loading'),
			draw: (value) => { progress = value; },
			done: stopPlay
		});
	}

	/** 사람이 진행도를 고르면 재생이 그 자리를 밀어내지 않게 멈춘다. */
	function seek(value: number) {
		stopPlay();
		progress = value;
	}

	$effect(() => {
		if (statuses.includes('failed')) untrack(stopPlay);
	});

	let previous = untrack(() => current.id);
	$effect.pre(() => {
		const selection = current;
		void look;
		untrack(() => {
			stopPlay();
			if (selection.id !== previous) {
				previous = selection.id;
				solo = false;
				progress = 0;
			}
		});
	});

	/** 원본을 고르면 사라질 단추에서 그대로 남는 제목으로 초점을 옮긴다. */
	function showOriginal(id: string) {
		heading?.focus({ preventScroll: true });
		choose(id);
	}

	/** 같은 장면을 단독과 비교 사이에서 전환할 때도 입력의 기준이 달라진다. */
	async function toggleSolo() {
		seek(0);
		solo = !solo;
		await tick();
		heading?.focus({ preventScroll: true });
	}
</script>

{#snippet requestPreview(overlay: Snippet<[HTMLIFrameElement]>)}
	<ScenePlayer {generation} scene={shown} {look} {progress} playing={false} {onPreview} {overlay} label="요청" named={false} onshow={(value) => pointing = value} />
{/snippet}

<section aria-label="컴포넌트 미리보기" class="flex min-w-0 flex-1 flex-col bg-canvas">
	<div class="flex min-h-bar flex-wrap items-center gap-x-3 gap-y-1 border-b bg-background px-page py-1.5 md:min-h-11">
		<h2 bind:this={heading} tabindex="-1" class="min-w-0 text-sm font-semibold wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-ring">{current.name}</h2>
		{#if comparison.second}
			<span class="text-2xs text-muted-foreground">{comparisonText}</span>
		{:else if current.variantOf !== null}
			<span class="text-2xs text-muted-foreground">변형 단독</span>
		{/if}
		<div class="ml-auto">
			<request.Compose workspace={request.workspace} keepDrafts={request.keepDrafts} scene={current} pause={stopPlay}
				linked={view.get('request')} mark={Number(view.get('mark'))} related={view.get('related') === '1'}
				picture={shown.previewError === null ? {
					label: current.name + ' · ' + Math.round(progress * 100) + '%',
					basis: { picture: 'scene:' + theme + ':' + look.canvas.width + '/' + look.canvas.height + ':' + Number(solo) + ':' + generation.id,
						scene: shown.id, progress, canvas: { w: look.canvas.width, h: look.canvas.height } },
					render: requestPreview
				} : undefined}
				using={decks.list?.filter((item) => item.scenes.includes(current.id)) ?? (decks.failed ? null : undefined)} />
		</div>
		<div class="flex flex-wrap items-center justify-end gap-x-3 gap-y-1 max-sm:w-full">
			{#if current.variantOf !== null}
				<div class="flex flex-wrap items-center gap-field">
					{#if original}
						<Button variant="ghost" onclick={() => showOriginal(original.id)}>원본만 열기</Button>
					{/if}
					{#if comparison.notice === null}
						<Button variant="outline" onclick={toggleSolo}>{solo ? '비교로 돌아가기' : '변형만 열기'}</Button>
					{/if}
				</div>
			{/if}
			{@render tools()}
		</div>
	</div>
	<div class="@container grid min-w-0 grid-cols-1 content-start gap-field p-pane md:p-page">
		{#if comparison.notice}
			<!-- 까닭은 장면을 고치는 사람에게 필요하다. 칸 이름이 든 긴 글이라 접어 둔다 -->
			<div role="status" class="text-muted-foreground">
				<details>
					<summary class="cursor-pointer [@media(hover:none)]:py-3">원본과 나란히 볼 수 없어 변형만 보입니다.</summary>
					<p class="mt-1 wrap-anywhere">{comparison.notice}</p>
				</details>
			</div>
		{/if}
		{#if first.previewError === null}
			<div class="mx-auto flex w-full max-w-5xl items-center justify-between gap-field">
				<PreviewLook themes={generation.themes} {theme} {ratio} {usual} {view} names={themeNames} />
				<code class="hidden min-w-0 truncate font-mono text-2xs text-muted-foreground @lg:block" title={current.id}>{current.id}</code>
			</div>
		{/if}
		<div class={comparison.second ? 'grid grid-cols-2 gap-field md:gap-pane' : 'mx-auto w-full max-w-5xl'}>
			{#if pointing && !comparison.second}
				<div class={look.canvas.height === 800 ? 'aspect-16/10' : 'aspect-video'}></div>
			{:else}
				<ScenePlayer
					{generation} scene={first} {look} {progress} playing={playing !== null} {onPreview} bind:status={firstStatus}
					label={current.variantOf === null ? '컴포넌트' : comparison.second ? '원본' : '변형'} named={comparison.second !== null}
				/>
			{/if}
			{#if comparison.second && !pointing}
				<ScenePlayer {generation} scene={comparison.second} {look} {progress} playing={playing !== null} {onPreview} bind:status={secondStatus} label="변형" named />
			{/if}
		</div>
		{#if first.previewError === null && first.beats?.length}
			<div class="mx-auto w-full max-w-5xl">
				<SceneProgress {progress} beats={first.beats} playing={playing !== null} {seek}
					toggle={() => playing ? stopPlay() : play(first)} />
			</div>
		{/if}
	</div>
</section>
