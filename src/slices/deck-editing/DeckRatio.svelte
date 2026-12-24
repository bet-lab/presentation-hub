<script lang="ts">
	import { tick } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import { fitState, madeWith, ratioName, RATIOS, type createDeckRatio, type FitWay, type RatioSearch } from './deck-ratio.client.ts';
	import type { DeckJson } from './format.wire.ts';

	let { deck, writable, ratio, search }: {
		deck: DeckJson; writable: boolean; ratio: ReturnType<typeof createDeckRatio>; search: RatioSearch | null;
	} = $props();
	const now = $derived(ratioName(deck.canvas));
	const fit = $derived(fitState(deck));
	const note = $derived(!fit ? '' : fit.way === 'keep' ? '만든 모양 그대로 가운데에 놓습니다.' : fit.way === 'redraw' ? '새 비율에 맞춰 다시 배치합니다.' :
		`${fit.count - fit.redraw}개는 모양 그대로 가운데에 놓고, 그림이 화면 끝에 닿는 ${fit.redraw}개는 다시 그립니다.`);
	const ways: { value: FitWay; label: string }[] = [
		{ value: 'each', label: '구간마다 맞춤' }, { value: 'keep', label: '모양 그대로' }, { value: 'redraw', label: '다시 그리기' }
	];
	const item = 'h-8 flex-1 aria-checked:bg-accent aria-checked:font-semibold [@media(hover:none)]:h-11';
	let root = $state<HTMLElement>();
	let stop = $state<HTMLButtonElement | null>(null);
	let origin: HTMLElement | null = null;

	/** 찾는 동안에는 단추를 끈다. 초점을 잃지 않게 「취소」로 옮겼다가 끝나면 고른 단추로 돌려준다. */
	function run(group: string, act: () => void) {
		const held = root?.querySelector<HTMLElement>(group);
		origin = held?.contains(document.activeElement) ? held : null;
		act();
		if (search && origin) void tick().then(() => stop?.focus());
	}
	$effect(() => {
		if (search || !origin) return;
		const group = origin;
		origin = null;
		if (document.activeElement === document.body) group.querySelector<HTMLElement>('[aria-checked="true"]')?.focus();
	});
</script>

<div bind:this={root} class="grid gap-2" aria-busy={!!search} data-deck-ratio>
	<div class="grid gap-1" data-ratio>
		<span class="font-medium">화면 비율</span>
		<ToggleGroup.Root type="single" variant="outline" class="w-full" aria-label="화면 비율" disabled={!writable || !!search}
			bind:value={() => now, (next) => {
				const picked = RATIOS.find((name) => name === next);
				if (picked) run('[data-ratio]', () => ratio.change(picked));
			}}>
			{#each RATIOS as value (value)}<ToggleGroup.Item {value} class={item}>{value}</ToggleGroup.Item>{/each}
		</ToggleGroup.Root>
	</div>
	{#if search}
		<div class="flex items-center gap-2" data-ratio-search>
			<p class="min-w-0 grow text-2xs text-muted-foreground">
				<span role="status">그림이 화면 끝에 닿는 구간을 찾는 중입니다.</span>
				{#if search.total}<span class="tabular-nums whitespace-nowrap">{search.done}/{search.total}</span>{/if}
			</p>
			<!-- 다른 탭에 다녀와 이 칸을 새로 그렸으면 돌아갈 곳이 비어 있다. -->
			<Button bind:ref={stop} variant="outline" size="sm" class="[@media(hover:none)]:h-11" onclick={ratio.cancel}
				onfocus={() => origin ??= root?.querySelector<HTMLElement>('[data-ratio]') ?? null}>취소</Button>
		</div>
	{/if}
	{#if fit}
		<div class="grid gap-1" data-ratio-fit>
			<span class="font-medium">{madeWith(fit.ratio)} 구간 {fit.count}개</span>
			<ToggleGroup.Root type="single" variant="outline" class="w-full" aria-label="비율이 다른 구간" disabled={!writable || !!search}
				bind:value={() => fit.way, (next) => run('[data-ratio-fit]', () => ratio.fit(next || fit.way))}>
				{#each ways as { value, label } (value)}<ToggleGroup.Item {value} class={item}>{label}</ToggleGroup.Item>{/each}
			</ToggleGroup.Root>
			<p class="text-2xs text-muted-foreground">{note}</p>
		</div>
	{/if}
</div>
