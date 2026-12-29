<!-- 저장한 번호와 그때 읽은 자료다. 라이브에서 참고한 위치는 실험의 그림에 붙이지 않는다. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { ChevronDown } from '@lucide/svelte';
	import ObjectData from './ObjectData.svelte';
	import { markName, objectName } from './object.values.ts';
	import { primaryMarks, sourceSheet } from './place.client.ts';
	import { pointLabel } from './point-label.client.ts';
	import type { MarkJson, RequestTargetJson } from './request.wire.ts';

	let { target, historical = false, href, locate, active, controls }: {
		target: RequestTargetJson;
		historical?: boolean;
		href?: (n: number) => string | null;
		locate?: (n: number) => void;
		active?: number;
		controls?: Snippet<[number]>;
	} = $props();
	const picked = $derived('segment' in target ? target : null);
	const focus = $derived('focus' in target ? target.focus : null);
	const reference = $derived(picked?.reference);
	const marks = $derived(primaryMarks(target));
	const uid = $props.id();
	// 그림에서 위치를 고르는 동작과 독립적이다. 두 곳을 함께 펼쳐 원본을 대조할 수 있다.
	let expanded = $state<Record<number, boolean>>({});
	const touch = '[@media(hover:none)]:min-h-11';
	const label = 'inline-block max-w-full text-left text-xs font-semibold wrap-anywhere underline underline-offset-4 hover:text-selected';

	/** 정지 그림은 원본에 대한 백분율, 그 밖에는 그림을 만든 캔버스의 px로 표시한다. */
	function area({ x, y, w, h }: MarkJson['region'], relative = false) {
		const value = (n: number) => Number((relative ? n * 100 : n).toFixed(2)) + (relative ? '%' : 'px');
		return `왼쪽 ${value(x)} · 위 ${value(y)} · ${value(w)} × ${value(h)}`;
	}
</script>

{#snippet data(mark: MarkJson, link?: string | null, live = false)}
	<div class={['min-w-0', active === mark.n && 'bg-muted']} data-pin-mark={mark.n}>
		<div class="flex flex-wrap items-center gap-x-2">
			{#if link}
				<!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- targetHref가 현재 작업 공간과 번호로 만든 허브 주소다. -->
				<a class={[label, touch, 'content-center']} href={link} data-sveltekit-preload-data="off">{pointLabel(mark)}</a>
			{:else if !live && locate}
				<button type="button" class={[label, touch]} aria-pressed={active === mark.n} onclick={() => locate?.(mark.n)}>{pointLabel(mark)}</button>
			{:else}
				<p class="text-xs font-semibold wrap-anywhere">{pointLabel(mark)}</p>
			{/if}
			<div class="ml-auto flex flex-wrap items-center gap-1">
				<button type="button" class={[touch, 'inline-flex min-h-7 items-center gap-1 px-1 text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring']}
					aria-label={markName(mark.n) + ' 세부 정보'} aria-expanded={!!expanded[mark.n]} aria-controls={uid + '-' + mark.n}
					onclick={() => expanded[mark.n] = !expanded[mark.n]}>
					<ChevronDown aria-hidden="true" class={['size-3.5', expanded[mark.n] && 'rotate-180']} />
					세부 정보
				</button>
				{#if controls && !live}{@render controls(mark.n)}{/if}
			</div>
		</div>
		<div id={uid + '-' + mark.n} data-pin-details={mark.n} hidden={!expanded[mark.n]} class="space-y-1 pb-2">
			<p class="text-2xs text-muted-foreground tabular-nums">{area(mark.region, focus?.canvas.w === 1 && focus.canvas.h === 1)}</p>
			{#if mark.object}<ObjectData object={mark.object} />{/if}
		</div>
	</div>
{/snippet}

{#if picked?.object}
	<p class="text-xs font-medium">{objectName(picked.object)}</p>
	<ObjectData object={picked.object} />
{/if}
{#if picked?.region}
	<p class="text-2xs text-muted-foreground tabular-nums">{area(picked.region)}</p>
{/if}
{#if marks.length || reference}
	<div class="grid min-w-0 grid-cols-1 gap-1" data-target-data>
		{#if historical}<p class="text-xs text-muted-foreground">요청 당시 가리킨 항목</p>{/if}
		{#if reference}
			<p class="text-xs font-semibold">실험 · 수정할 곳</p>
			{#if !marks.length}<p class="text-xs text-muted-foreground">슬라이드 전체</p>{/if}
		{:else if focus}
			<p class="text-xs text-muted-foreground">
				{[sourceSheet(focus.picture)?.label, focus.scene, focus.progress !== undefined && `진행도 ${Number((focus.progress * 100).toFixed(2))}%`,
					focus.canvas.w === 1 ? '원본 기준' : `${focus.canvas.w} × ${focus.canvas.h}px`].filter(Boolean).join(' · ')}
			</p>
		{/if}
		{#each marks as mark (mark.n)}{@render data(mark, href?.(mark.n))}{/each}
		{#if reference}
			<p class="mt-1 text-xs font-semibold">라이브 · 참고만</p>
			<p class="text-2xs wrap-anywhere text-muted-foreground">
				{reference.segment} · {reference.beat === undefined ? '첫 장면' : `진행도 ${Number((reference.beat * 100).toFixed(2))}%`}
				· {reference.canvas.w} × {reference.canvas.h}px · <span title={reference.revision}>{reference.revision.slice(0, 10)}</span>
			</p>
			{#each reference.marks as mark (mark.n)}{@render data(mark, null, true)}{/each}
		{/if}
	</div>
{/if}
