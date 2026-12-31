<!-- 무대에서 고른 요소의 글꼴, 굵기, 크기, 정렬, 자리, 폭. -->
<script lang="ts">
	import { onDestroy } from 'svelte';
	import { AlignCenter, AlignLeft, AlignRight, AtSign, Paintbrush, RotateCcw, TextCursorInput } from '@lucide/svelte';
	import { hideResult, showResult } from '$hub-ui/parts/result-toast.ts';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import * as Field from '$hub-ui/ui/field/index.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';
	import ElementLink from './ElementLink.svelte';
	import Choice from './Choice.svelte';
	import { roleFont } from './deck-type.client.ts';
	import { copyReference } from './editor-tab.svelte.ts';
	import type { EditorPart } from './editor.client.ts';
	import type { PinPanel } from './editor-pins.svelte.ts';
	import { elementLine, twinsOf } from './element-summary.client.ts';
	import { MOVE_LIMIT, WIDTH_LIMIT } from './element-drag.client.ts';
	import type { ElementTool } from './element-tool.svelte.ts';
	import type { FieldJson } from './ports.ts';
	import InspectorChoice from './InspectorChoice.svelte';
	import InspectorInput from './InspectorInput.svelte';
	import type { AdjustPatch } from './overlay.client.ts';
	import { segmentReference } from './segment-reference.client.ts';
	import { EVERY_WEIGHT, nearestWeight, weightLabel } from './theme-fonts.client.ts';
	import { readThemeFonts } from './theme-fonts.svelte.ts';

	let { view, actions, tool, undo, pins }: EditorPart & { tool: ElementTool; undo(): void; pins: PinPanel } = $props();
	const uid = $props.id();
	const BASE = 'base';
	const ALIGNS = [['left', '왼쪽 맞춤', AlignLeft], ['center', '가운데 맞춤', AlignCenter], ['right', '오른쪽 맞춤', AlignRight]] as const;
	const WARNINGS = { outside: '화면 밖으로 나갑니다.', overlap: '다른 글과 겹칩니다.', pushes: '다른 글이 화면 밖으로 밀립니다.' } as const;
	const theme = readThemeFonts(() => ({ css: view.generation.themes[view.deck.theme]?.css, theme: view.deck.theme }));
	const picked = $derived(tool.picked);
	const free = $derived(view.segment?.scene === 'free-layout');
	const disabled = $derived(!tool.editable || tool.away !== '');
	const item = $derived(tool.whole ? tool.all : tool.own);
	/** 이 항목을 뺀 값. 여기로 돌아오면 덱에 적은 값을 지운다 */
	const base = $derived(tool.whole ? picked?.letters?.scene : picked?.letters?.without);
	const twins = $derived(twinsOf(view));
	let issue = $state('');
	// 적던 칸이 시도와 되돌리기를 무대에만 하게 한다. 저장은 change가 한다.
	const part = $derived({ view: { ...view, writable: !disabled }, actions: { ...actions, cancel: tool.cancel } });
	const movable = $derived(picked?.shift ? part : { ...part, view: { ...view, writable: false } });
	/** 다른 요소를 고르거나 적는 중에 덱이 바깥에서 바뀌면 칸을 새로 연다 */
	const field = $derived([picked?.place.at, picked?.place.text, tool.whole, tool.breaks].join('\n'));

	const familyOf = (name: string | null) => theme.fonts?.families.find((family) => family.name === name) ?? null;
	const baseFamily = $derived(familyOf(base?.family ?? null));
	const font = $derived(item?.font === undefined || !theme.fonts ? null : roleFont(theme.fonts, 'body', item.font));
	const family = $derived(font && !font.missing ? font.family : baseFamily);
	const fonts = $derived([
		{ value: BASE, label: baseFamily?.label ?? '원래 글꼴' },
		...(theme.fonts?.families ?? []).filter((one) => one !== baseFamily).map(({ name, label }) => ({ value: name, label }))
	]);
	const weight = $derived(item?.weight ?? base?.weight ?? 400);
	const weights = $derived((family?.weights ?? EVERY_WEIGHT).map((value) => ({ value: String(value), label: weightLabel(value) })));

	const pixels = (label: string, min: number, max: number): Extract<FieldJson, { kind: 'number' }> =>
		({ kind: 'number', label, description: null, unit: 'px', min, max, step: 1 });
	/** 처음 값이면 덱에 적지 않는다 */
	const unless = <T,>(value: T, first: T | undefined): T | null => (value === first ? null : value);

	function letters(patch: AdjustPatch, preview = false) {
		issue = '';
		return tool.change('letters', patch, preview);
	}
	/** 그 글꼴에 없는 굵기는 브라우저가 흉내 내 그린다. 가장 가까운 굵기로 함께 바꾼다 */
	function chooseFont(next: string) {
		const chosen = next === BASE ? baseFamily : familyOf(next);
		return letters({ font: next === BASE ? null : next, ...(chosen && { weight: unless(nearestWeight(chosen, weight), base?.weight) }) });
	}
	function move(axis: 0 | 1, value: number, preview = false) {
		const [x, y] = tool.move;
		return tool.moveTo(axis ? [x, value] : [value, y], preview);
	}

	function spread() {
		const done = tool.spread();
		issue = typeof done === 'string' ? done : '';
		if (typeof done === 'string') return;
		const { count, cleared } = done;
		const after = actions.current().deck;
		showResult(cleared ? `모양이 같은 다른 슬라이드 ${count}장에서 이 요소를 원래대로 되돌렸습니다.` : `모양이 같은 다른 슬라이드 ${count}장에 이 요소의 값을 적용했습니다.`, {
			id: 'element-spread', action: {
				label: '되돌리기',
				run() {
					if (actions.current().deck === after) undo();
					else actions.notify('그 뒤에 고친 내용이 있어 되돌리지 않았습니다. 필요하면 위의 되돌리기를 차례로 누르세요.');
				}
			}
		});
	}
	function copy() {
		const now = actions.current();
		if (!picked || !now.segment) return;
		void copyReference(segmentReference({ ...now, chosen: [now.segment.id] }, location.origin + location.pathname, elementLine(picked, tool.own, tool.all)));
	}
	const touch = '[@media(hover:none)]:h-11';
	onDestroy(() => hideResult('element-spread'));
</script>

{#snippet link()}
	{#if picked}
		{#key JSON.stringify([view.segment?.id, picked.place, view.segment?.links])}
			<ElementLink {view} {actions} place={picked.place} matched={tool.link} disabled={disabled || tool.inTransition} />
		{/key}
	{/if}
{/snippet}

{#if picked && free && !picked.letters}
	{@render link()}
{:else if picked}
	<section class="element grid gap-2 border-b pb-4" aria-labelledby={uid + '-title'} data-element-panel>
		<div class="flex items-center gap-1">
			<h2 id={uid + '-title'} class="mr-auto font-semibold">고른 요소</h2>
			{#if !free}
				<Button variant="ghost" size="sm" class={touch} disabled={picked.top || tool.paused || tool.inTransition} onclick={() => tool.up()}>상위 요소</Button>
			{/if}
			<Button variant="ghost" size="sm" class={touch} disabled={disabled || !(tool.own || (tool.whole && tool.all))} onclick={() => { issue = tool.reset(); }}>
				<RotateCcw aria-hidden="true" />원래대로</Button>
		</div>
		<p class="line-clamp-2 break-words text-muted-foreground">{[picked.name, picked.text].filter(Boolean).join(' · ')}</p>
		{@render link()}
		{@render pins.element(tool.requestPoint)}
		{#if tool.away}<p role="status" class="text-muted-foreground">{tool.away}</p>{/if}
		{#if picked.letters && picked.list}
			<ToggleGroup.Root type="single" variant="outline" class="w-full" aria-label="바꿀 글"
				bind:value={() => tool.whole ? 'all' : 'one', (next) => { if (next) tool.whole = next === 'all'; }}>
				{#each [['one', '이 글만'], ['all', '이 칸의 글 모두']] as [value, label] (value)}
					<Choice {value}>{label}</Choice>
				{/each}
			</ToggleGroup.Root>
		{/if}
		{#if picked.letters && base}
			<div class="flex flex-wrap items-center gap-1">
				<Button variant="outline" size="sm" class={touch} disabled={disabled || tool.inTransition || tool.copying} onclick={() => { issue = tool.copyFormat(theme.fonts); }}>
					<Paintbrush aria-hidden="true" />서식 복사</Button>
				<Button variant="ghost" size="sm" class={touch} disabled={disabled || !tool.hasFormat} onclick={() => { issue = tool.resetFormat(); }}>
					테마 기본값으로 복원</Button>
			</div>
			{#if theme.failed}
				<div role="status" class="flex items-center gap-2 text-warning">
					<p class="min-w-0 grow">테마의 글꼴을 읽지 못했습니다.</p>
					<Button size="sm" variant="outline" class={touch} onclick={theme.retry}>다시 읽기</Button>
				</div>
			{/if}
			<div class="grid grid-cols-2 items-end gap-2">
				<InspectorChoice label="글꼴" name="element-font" options={fonts} disabled={disabled || !theme.fonts} choose={chooseFont}
					description={font?.missing ? '이 테마에 없는 글꼴입니다.' : null}
					value={!font || font.value === baseFamily?.name ? BASE : font.value ?? BASE} fallback={item?.font} />
				<InspectorChoice label="굵기" name="element-weight" options={weights} disabled={disabled || !theme.fonts} value={String(weight)} fallback={weightLabel(weight)}
					choose={(next) => letters({ weight: unless(Number(next), base.weight) })} />
			</div>
			<div class="grid grid-cols-2 gap-2">
				{#key field}
					<InspectorInput {part} label="글자 크기" name="element-size" value={item?.size ?? base.size} number={pixels('글자 크기', 4, 400)}
						change={(next, preview) => letters({ size: unless(Number(next), base.size) }, preview)} />
				{/key}
				{#if picked.width}
					<div class="grid content-start gap-1">
						<span class="font-medium">정렬</span>
						<ToggleGroup.Root type="single" variant="outline" class="w-full" aria-label="정렬" aria-describedby={picked.aligns ? undefined : uid + '-align'}
							disabled={disabled || !picked.aligns}
							bind:value={() => item?.align ?? base.align, (next) => {
								if (next === 'left' || next === 'center' || next === 'right') issue = letters({ align: unless(next, base.align) });
							}}>
							{#each ALIGNS as [value, label, Icon] (value)}
								<Choice {value} aria-label={label} title={label}><Icon class="size-3.5" aria-hidden="true" /></Choice>
							{/each}
						</ToggleGroup.Root>
					</div>
				{/if}
			</div>
			{#if picked.width && !picked.aligns}
				<p id={uid + '-align'} class="text-2xs text-muted-foreground">글 폭만큼만 놓인 요소라 정렬을 바꿔도 움직이지 않습니다.</p>
			{/if}
		{/if}
		{#if !free}
			<div class="grid grid-cols-3 gap-2">
				{#key field}
					<InspectorInput part={movable} label="가로 이동" name="element-x" value={tool.move[0]} number={pixels('가로 이동', -MOVE_LIMIT, MOVE_LIMIT)}
						change={(next, preview) => move(0, Number(next), preview)} />
					<InspectorInput part={movable} label="세로 이동" name="element-y" value={tool.move[1]} number={pixels('세로 이동', -MOVE_LIMIT, MOVE_LIMIT)}
						change={(next, preview) => move(1, Number(next), preview)} />
					{#if picked.width}
						{@const { without } = picked.width}
						<InspectorInput {part} label="폭" name="element-width" value={tool.own?.width ?? without} number={pixels('폭', 1, WIDTH_LIMIT)}
							change={(next, preview) => tool.change('own', { width: unless(Number(next), without) }, preview)} />
					{/if}
				{/key}
			</div>
			{#if !picked.shift}<p class="text-2xs text-muted-foreground">이 요소는 옮길 수 없습니다. 상위 요소를 골라 옮기세요.</p>{/if}
		{/if}
		{#if picked.warn.length}
			<div role="status" class="text-warning" data-element-warning>{#each picked.warn as warning (warning)}<p>{WARNINGS[warning]}</p>{/each}</div>
		{/if}
		<div class="flex flex-wrap gap-1">
			{#if tool.field !== null}
				<Button variant="outline" class={touch} {disabled} title="슬라이드에서 이 글을 두 번 눌러도 됩니다" onclick={() => tool.write()} data-write-text>
					<TextCursorInput aria-hidden="true" />글 고치기</Button>
			{/if}
			<Button variant="outline" class={touch} onclick={copy}><AtSign aria-hidden="true" />에이전트용 주소 복사</Button>
			{#if twins.length && !free}
				<Button variant="outline" class={touch} {disabled} onclick={spread}>모양이 같은 슬라이드 {twins.length}장에도 적용</Button>
			{/if}
		</div>
		{#if issue}<Field.Error>{issue}</Field.Error>{/if}
	</section>
{/if}

<style>
	@media (hover: none) {
		.element :global(:is([data-slot='select-trigger'], [data-slot='input-group'])) { height: 2.75rem; }
	}
</style>
