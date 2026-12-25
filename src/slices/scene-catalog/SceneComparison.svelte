<!-- 같은 입력을 받는 장면만 나란히 그린다. 선택이 바뀌면 단독 보기와 직접 조작을 끝낸다. -->
<script lang="ts">
	import { tick, untrack } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { SceneScreenJson, ScreenSceneJson } from './catalog.wire.ts';
	import type { SceneRequestSlot } from './request-slot.client.ts';
	import type { PreviewStatus } from './preview.client.ts';
	import { previewScenes } from './compare.client.ts';
	import ScenePlayer from './ScenePlayer.svelte';
	import SceneProgress from './SceneProgress.svelte';

	let { generation, current, choose, request, onPreview }: {
		generation: NonNullable<SceneScreenJson['generation']>;
		current: ScreenSceneJson;
		choose: (id: string) => void;
		request: SceneRequestSlot;
		onPreview: () => void;
	} = $props();

	let solo = $state(false);
	let progress = $state(0);
	let direct = $state<string | null>(null);
	let firstStatus = $state<PreviewStatus>('waiting');
	let secondStatus = $state<PreviewStatus>('waiting');
	const comparisonText = $derived(
		firstStatus === 'blocked' || secondStatus === 'blocked' ? '비교 일시 중단'
			: firstStatus === 'ready' && secondStatus === 'ready' ? '원본과 같은 내용으로 비교' : '비교 준비 중'
	);
	const comparison = $derived(previewScenes(generation.scenes, current, solo));
	const original = $derived(generation.scenes.find((item) => item.id === current.variantOf));
	let heading = $state<HTMLElement | null>(null);

	// 미리보기 입력이 없으면 무대를 올리지 않으므로 기다릴 응답도 없다.
	$effect(() => {
		if (!comparison.first || comparison.first.previewError !== null) onPreview();
	});

	let previous = untrack(() => current.id);
	$effect.pre(() => {
		const selection = current;
		untrack(() => {
			if (direct !== null && document.activeElement instanceof HTMLIFrameElement) heading?.focus({ preventScroll: true });
			direct = null;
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
		direct = null;
		progress = 0;
		solo = !solo;
		await tick();
		heading?.focus({ preventScroll: true });
	}
</script>

<section aria-label="무대" class="flex min-w-0 flex-1 flex-col bg-canvas">
	<div class="flex min-h-bar flex-wrap items-center gap-x-3 gap-y-1 border-b bg-background px-page py-1.5 md:min-h-11">
		<h2 bind:this={heading} tabindex="-1" class="min-w-0 text-sm font-semibold wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-ring">{current.name}</h2>
		{#if comparison.second}
			<span class="text-2xs text-muted-foreground">{comparisonText}</span>
		{:else if solo}
			<span class="text-2xs text-muted-foreground">변형 단독</span>
		{/if}
		<div class="ml-auto flex flex-wrap items-center gap-field">
			{#if current.variantOf !== null}
				{#if original}
					<Button variant="ghost" onclick={() => showOriginal(original.id)}>원본만 열기</Button>
				{/if}
				<Button variant="outline" onclick={toggleSolo}>{solo ? '비교로 돌아가기' : '변형만 열기'}</Button>
			{/if}
			<request.Compose workspace={request.workspace} keepDrafts={request.keepDrafts} scene={current} />
		</div>
	</div>
	<div class="grid min-w-0 grid-cols-1 content-start gap-field p-pane md:p-page">
		{#if comparison.notice}
			<p role="status" class="rounded-md border bg-background p-pane wrap-anywhere text-warning">
				두 장면을 비교할 수 없습니다. {comparison.notice}
			</p>
		{/if}
		{#if comparison.first}
			{@const first = comparison.first}
			{#if first.previewError === null}
				<SceneProgress bind:progress beats={first.beats} />
			{/if}
			<div class={comparison.second ? 'grid grid-cols-2 gap-field md:gap-pane' : 'mx-auto w-full max-w-5xl'}>
				<ScenePlayer
					{generation} scene={first} {progress} {onPreview} bind:direct bind:status={firstStatus}
					label={solo ? '변형' : current.variantOf ? '원본' : '장면'}
				/>
				{#if comparison.second}
					<ScenePlayer {generation} scene={comparison.second} {progress} {onPreview} bind:direct bind:status={secondStatus} label="변형" />
				{/if}
			</div>
		{/if}
	</div>
</section>
