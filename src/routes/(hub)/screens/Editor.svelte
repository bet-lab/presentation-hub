<!--
	편집기 화면. 머리줄 아래에 구간 목록, 캔버스, 내용 칸을 나눈 칸 셋으로 둔다. 좁은 화면에서는 셋을 위아래로 쌓는다.
	고른 정지 자리의 정본은 주소의 ?stop=(1부터 센 번호)이고, 고른 구간은 그 자리가 든 구간이다.
-->
<script lang="ts">
	import CheckIcon from '@lucide/svelte/icons/check';
	import PlayIcon from '@lucide/svelte/icons/play';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import { cn } from '$hub-ui/cn.ts';
	import { IsMobile } from '$hub-ui/hooks/is-mobile.svelte.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Resizable from '$hub-ui/ui/resizable/index.ts';
	import ContentPanel from './ContentPanel.svelte';
	import type { EditorView } from './editor-view.ts';
	import PageHeader from './PageHeader.svelte';
	import SegmentList from './SegmentList.svelte';
	import StageCanvas from './StageCanvas.svelte';
	import StopBar from './StopBar.svelte';
	import { FOCUS } from './surface.ts';

	let { view }: { view: EditorView } = $props();

	// 서버가 그린 넓은 배치로 먼저 붙은 뒤에 좁은 화면인지를 본다. 배치가 정해지기 전(null)에는 발표 화면을 띄우지 않는다
	const mobile = new IsMobile();
	let mounted = $state(false);
	onMount(() => {
		mounted = true;
	});
	const layout = $derived(mounted ? (mobile.current ? 'narrow' : 'wide') : null);
	// 얕게 바꾼 보기 상태는 page.shallow 에, 처음 읽은 주소는 page.url 에 있다
	const url = $derived(new URL((page.shallow?.url ?? page.url).href));
	const stop = $derived.by(() => {
		const asked = Number(url.searchParams.get('stop'));
		return Number.isInteger(asked) && asked >= 1 && asked <= view.stops ? asked - 1 : view.defaultStop;
	});
	const segment = $derived(view.segments.find((item) => item.stops.some((at) => at.index === stop)) ?? view.segments[0]);

	// 나눔 손잡이는 평소에 보이지 않고, 가리키거나 끌 때만 가는 선으로 드러난다
	const HANDLE = 'bg-transparent transition-colors hover:bg-border data-[active=pointer]:bg-ring focus-visible:ring-2';

	const select = (next: number): void => {
		if (next < 0 || next >= view.stops) return;
		const kept = [...url.searchParams].filter(([key]) => key !== 'stop');
		const search = new URLSearchParams([...kept, ['stop', String(next + 1)]]).toString();
		void goto(resolve(`/(hub)/decks/[id]/edit?${search}`, { id: view.deck.id }), { replace: true, reset: false, shallow: true });
	};
</script>

<div class="flex min-h-0 min-w-0 flex-1 flex-col">
	<PageHeader title={view.deck.title}>
		{#snippet status()}
			<p class="hidden shrink-0 items-center gap-1 text-xs text-muted-foreground sm:flex">
				<CheckIcon class="size-3.5" aria-hidden="true" />
				저장됨
			</p>
		{/snippet}
		{#snippet actions()}
			<!-- 채운 단추는 초점 테두리가 채움에 묻히므로, 옅은 후광 대신 바깥에 띄운 선을 둔다 -->
			<Button
				href={resolve('/decks/[id]/present', { id: view.deck.id })}
				target="_blank"
				rel="noopener"
				class={cn(FOCUS, 'focus-visible:ring-0')}
			>
				<PlayIcon data-icon="inline-start" />
				발표
			</Button>
		{/snippet}
	</PageHeader>

	{#if segment === undefined}
		<div class="m-2 mt-0 flex flex-1 items-center justify-center rounded-xl bg-canvas p-pane text-center">
			<p class="text-lg font-semibold text-balance">구간이 없습니다.</p>
		</div>
	{:else if layout === 'narrow'}
		<div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
			<div class="shrink-0 px-page">
				<StageCanvas deck={view.deck} {stop} live class="aspect-4/3" />
				<StopBar {segment} {stop} total={view.stops} onselect={select} />
			</div>
			<div class="shrink-0">
				<SegmentList {view} {stop} onselect={select} />
			</div>
			<div class="shrink-0">
				<ContentPanel {segment} />
			</div>
		</div>
	{:else}
		<!-- 세 칸은 선 없이 나뉜다. 가운데 칸의 캔버스 둘레만 옅은 면으로 물러나 양옆의 칸을 가른다 -->
		<Resizable.PaneGroup direction="horizontal" class="min-h-0 flex-1 pt-2">
			<Resizable.Pane defaultSize={23} minSize={16} maxSize={34}>
				<SegmentList {view} {stop} onselect={select} />
			</Resizable.Pane>
			<Resizable.Handle class={HANDLE} />
			<Resizable.Pane defaultSize={53} minSize={30}>
				<div class="flex h-full min-h-0 flex-col">
					<StageCanvas deck={view.deck} {stop} live={layout === 'wide'} class="flex-1" />
					<StopBar {segment} {stop} total={view.stops} onselect={select} />
				</div>
			</Resizable.Pane>
			<Resizable.Handle class={HANDLE} />
			<Resizable.Pane defaultSize={24} minSize={18} maxSize={38}>
				<ContentPanel {segment} />
			</Resizable.Pane>
		</Resizable.PaneGroup>
	{/if}
</div>
