<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Dialog from '$hub-ui/parts/dialog/index.ts';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import type { Difference, Place, Result } from './theme-diff.client.ts';
	import type { ThemeDiffState } from './theme-diff.svelte.ts';
	import ThemeInspectOverlay from './ThemeInspectOverlay.svelte';
	import ThemeInspectPanel from './ThemeInspectPanel.svelte';
	import ThemeStage from './ThemeStage.svelte';
	import { themeInspection } from './theme-inspect.svelte.ts';

	let { diff, enabled, current, candidate, canvas, check }: {
		diff: ThemeDiffState; enabled: boolean; current: string; candidate: string; canvas: { w: number; h: number }; check(): void;
	} = $props();
	const status = $derived(diff.status);
	const running = $derived(status === 'running');
	const rows = $derived.by(() => {
		const list = diff.results.filter(({ changes }) => changes.length);
		if (status === 'cancelled') for (const place of diff.remaining) {
			list.push({ place, changes: [{ kind: '확인하지 못함', text: '비교를 취소했습니다.' }] });
		}
		return list;
	});
	const missed = $derived(diff.results.filter(({ balanceMiss }) => balanceMiss));
	const unsupported = $derived(missed.some(({ balanceMiss }) => balanceMiss === 'browser'));
	const unchanged = $derived(diff.results.filter(({ changes, balanceMiss }) => !changes.length && !balanceMiss).length);
	const counts = $derived.by(() => {
		const kinds = ['새로 생김', '전부터 있음', '풀림', '달라짐', '확인하지 못함'];
		const reasons = rows.flatMap(({ changes }) => changes);
		return kinds.flatMap((kind) => {
			const count = reasons.filter((item) => item.kind === kind).length;
			return count ? [kind + ' ' + count + (kind === '확인하지 못함' ? '개 장면' : '건')] : [];
		});
	});
	const groups = $derived([false, true].map((skipped) => ({ skipped, group: rows.filter((row) => row.place.skipped === skipped) })));
	const label = (place: Place) => '슬라이드 ' + place.slide + (place.sceneCount > 1 ? ' · 장면 ' + place.scene : '');
	const inspection = themeInspection();
	let opened = $state(false);
	let selected = $state.raw<Result>();
	let before = $state(false);
	let opener: HTMLButtonElement;
	const src = $derived(selected && (before ? selected.place.current : selected.place.candidate));
	const picture = $derived(src + '#' + selected?.place.index);
	function show(result: Result, button: HTMLButtonElement) {
		opener = button;
		selected = result;
		const picked = result.changes.find(({ kind, at }) => kind === '새로 생김' && at !== undefined)
			?? result.changes.find(({ at }) => at !== undefined) ?? result.changes[0];
		before = picked.kind === '풀림' || !!picked.currentOnly;
		inspection.select(picked.at);
		opened = true;
	}
	$effect(() => { if (diff.blocked) opened = false; });
</script>

{#snippet reasons(changes: Difference[])}
	{#each changes as { kind, text }, i (i)}
		<span class="flex flex-wrap gap-x-2">
			<strong class={['font-semibold max-sm:basis-full', (kind === '새로 생김' || kind === '확인하지 못함') && 'text-destructive']}>{kind}</strong>
			<span>{text}</span>
		</span>
	{/each}
{/snippet}

<section data-diff={status ?? 'idle'} aria-label="덱 전체 비교" class="min-w-0 space-y-2 text-xs [@media(hover:none)]:[&_button]:min-h-11">
	<div class="flex flex-wrap items-center gap-x-3 gap-y-1">
		<!-- 취소 직후 덱을 다시 읽는 동안에도 같은 단추에 초점을 둔다. -->
		<Button data-diff-start variant="outline" aria-disabled={!running && !enabled}
			class="aria-disabled:pointer-events-none aria-disabled:opacity-50"
			onclick={running ? diff.cancel : enabled ? diff.start : undefined}>
			{running ? '비교 취소' : status ? '다시 비교' : '덱 전체 비교'}
		</Button>
		{#if running}
			<span role="status" class="tabular-nums">{diff.progress}</span>
		{:else}
			{#if status}
				<Button variant="ghost" onclick={diff.clear}>결과 닫기</Button>
			{:else}
				<span class="text-muted-foreground">덱과 요소의 글자 설정을 유지해 비교합니다.</span>
			{/if}
		{/if}
	</div>
	{#if status && !running}
		<div role="status">
			{#if status === 'stale'}
				<p>지난 결과입니다. 덱과 테마를 확인하고 다시 비교하거나 결과를 닫아 주세요.</p>
			{:else if status === 'failed'}
				<p>덱을 읽지 못해 비교를 마치지 못했습니다. 다시 시도해 주세요.</p>
			{:else}
				{#if status === 'cancelled'}<p>비교를 취소했습니다. 끝까지 확인하지 못했습니다.</p>{/if}
				{#if counts.length}
					<p class="flex flex-wrap gap-x-4 font-medium">
						{#each counts as count (count)}<span>{count}</span>{/each}
						{#if unchanged}<span>변화 없음 {unchanged}개 장면</span>{/if}
					</p>
				{:else if status === 'done'}
					<p>{missed.length ? '줄 수와 글자 넘침은 달라진 곳이 없습니다.' : `전체 ${diff.results.length}개 장면에서 바뀐 줄 수나 문제가 없습니다.`}</p>
				{/if}
			{/if}
		</div>
		{#if rows.length && status !== 'stale'}
			<div class="max-h-[40svh] overflow-auto rounded-md border" data-diff-list>
				{#each groups as { skipped, group } (skipped)}
					{#if group.length}
						<section data-diff-skip={skipped || undefined}>
							<h3 class="bg-muted px-3 py-1.5 font-semibold">{skipped ? '발표에서 제외한 슬라이드' : '발표할 슬라이드'} · {group.length}개 장면</h3>
							<ul class="divide-y">
								{#each group as result (result.place.index)}
									<li>
										<button type="button" data-diff-stop={result.place.index}
											class="grid min-h-11 w-full gap-x-3 gap-y-1 px-3 py-2 text-left hover:bg-accent focus-visible:outline-offset-[-2px] sm:grid-cols-[10rem_1fr]"
											onclick={(event) => show(result, event.currentTarget)}>
											<span class="font-semibold">{label(result.place)}</span>
											<span class="min-w-0 space-y-1">{@render reasons(result.changes)}</span>
										</button>
									</li>
								{/each}
							</ul>
						</section>
					{/if}
				{/each}
			</div>
		{/if}
		{#if missed.length && status !== 'stale'}
			<p role="status">본문 쏠림과 부제 간격을 재지 못한 장면 {missed.length}곳{unsupported ? ' · 이 브라우저는 화면의 화소 읽기를 지원하지 않습니다.' : ''}</p>
		{/if}
	{/if}
</section>

{#snippet overlay(frame: HTMLIFrameElement)}
	{#if selected}<ThemeInspectOverlay {inspection} {frame} of={picture} stop={selected.place.index} {canvas} />{/if}
{/snippet}
<Dialog.Root bind:open={opened}>
	<Dialog.Content data-diff-picture class="max-h-[92svh] grid-cols-[minmax(0,1fr)] overflow-y-auto break-keep wrap-anywhere sm:max-w-6xl"
		onCloseAutoFocus={(event) => { event.preventDefault(); opener?.focus({ preventScroll: true }); }}>
		{#if selected && src}
			<Dialog.Header>
				<Dialog.Title>{selected.place.skipped ? '발표에서 제외 · ' : ''}{label(selected.place)}</Dialog.Title>
				<Dialog.Description>{@render reasons(selected.changes)}</Dialog.Description>
			</Dialog.Header>
			<div role="group" aria-label="비교 그림" class="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
				<ToggleButton pressed={!before} onclick={() => before = false} class="h-auto min-h-7 max-w-full whitespace-normal">후보 · {candidate}</ToggleButton>
				<ToggleButton pressed={before} onclick={() => before = true} class="h-auto min-h-7 max-w-full whitespace-normal">현재 · {current}</ToggleButton>
			</div>
			<div class="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_21rem]">
				{#key src}
					<ThemeStage {src} fixed={canvas} name={before ? current : candidate} stop={selected.place.index} ratio={canvas.w + '/' + canvas.h} {check} keep {overlay} />
				{/key}
				<ThemeInspectPanel {inspection} of={picture} basis="덱과 요소의 글자 설정을 유지한 그림입니다." />
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
