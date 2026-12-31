<!-- 비교할 덱·묶음·테마·정지 자리와 보기 방식을 고른다. 고른 값은 모두 주소에 있고, 이 줄은 바꾸라고 알리기만 한다. -->
<script lang="ts">
	import { onDestroy, type Snippet } from 'svelte';
	import Columns from '@lucide/svelte/icons/columns-2';
	import Layers from '@lucide/svelte/icons/layout-template';
	import Grid from '@lucide/svelte/icons/grid-2x2';
	import Left from '@lucide/svelte/icons/chevron-left';
	import Right from '@lucide/svelte/icons/chevron-right';
	import Ruler from '@lucide/svelte/icons/ruler';
	import Search from '@lucide/svelte/icons/search';
	import X from '@lucide/svelte/icons/x';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import Toolbar from '$hub-ui/parts/Toolbar.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { statuses, type comparison } from './comparison.client.ts';
	import type { Directory } from './comparison.svelte.ts';
	import { advanceSlideKey, deckOptionLabel, optionLabel, type SlideKeyState, type StopPlace } from './positions.client.ts';
	import type { ThemeMeta } from './theme.wire.ts';

	let {
		selection, themes, directory, decks, duplicateDecks = new Set<string>(), deck, set, pair, detail, large, inspecting, applying, total, stop, places, usable, status,
		canFind = false, finding = false, findButton = $bindable<HTMLElement | null>(null),
		height = $bindable(0), toolbarElement = $bindable<HTMLElement | null>(null),
		update, choose, jump, close, toggleFind, copyButton, options
	}: {
		selection: ReturnType<typeof comparison>;
		themes: ThemeMeta[];
		directory: Directory | null;
		decks: { id: string; title: string }[];
		duplicateDecks?: ReadonlySet<string>;
		deck: string; set: string; pair: boolean;
		/** 한 테마의 견본과 스펙을 본다 */
		detail: boolean; large: boolean;
		/** 크게 보며 여백과 글꼴을 잰다 */
		inspecting: boolean;
		/** 덱의 글자 설정까지 둔 적용 결과를 크게 본다 */
		applying: boolean;
		total: number; stop: number; places: readonly StopPlace[] | null;
		/** 견본을 보고 있고, 덱을 고르면 그 덱의 테마를 바꿀 수 있다 */
		usable: boolean;
		status: string;
		canFind?: boolean;
		finding?: boolean;
		findButton?: HTMLElement | null;
		height?: number;
		toolbarElement?: HTMLElement | null;
		update: (patch: Record<string, string | null>) => void;
		choose: (id: string) => void;
		jump: (index: number) => void;
		close: () => void;
		toggleFind?: () => void;
		copyButton: Snippet<[ThemeMeta]>;
		/** 크게 볼 때 테마 옆에 두는 견본 고르개 */
		options: Snippet;
	} = $props();
	const { selected, other, choices } = $derived(selection);
	const hint = $props.id();
	/** 나란히 볼 때 상대 테마까지 한 줄에 들도록 아주 넓지 않은 창에서는 글만 둔다 */
	const iconic = 'max-[94rem]:hidden';
	const viewButton = '[@media(hover:none)]:min-w-11';
	/** 꺼진 쪽도 테두리를 그대로 두어 앞뒤가 한 쌍으로 보이게 하고, 꺼진 것은 아이콘으로 알린다 */
	const stepButton = '[@media(hover:none)]:min-w-11 disabled:opacity-100 disabled:[&_svg]:opacity-35';
	const optionName = ({ name, status }: ThemeMeta) => status === 'retired' ? name + ' · ' + statuses.retired : name;
	const sets = $derived([...new Set(themes.flatMap((theme) => theme.set ? [theme.set] : []))]);
	const deckOptions = $derived(decks.map((choice) => ({
		id: choice.id,
		label: deckOptionLabel(choice, duplicateDecks)
	})));
	const selectedDeckTitle = $derived.by(() => {
		if (!deck || !duplicateDecks.has(deck)) return undefined;
		return deckOptions.find((choice) => choice.id === deck)?.label ?? deck;
	});
	let typedState: SlideKeyState | null = null;
	let typedTimer: ReturnType<typeof setTimeout> | undefined;
	function resetTyped() {
		clearTimeout(typedTimer);
		typedTimer = undefined;
		typedState = null;
	}
	onDestroy(resetTyped);
	$effect.pre(() => { void deck; void total; resetTyped(); });

	/** 크게 보며 앞뒤 테마를 견줄 때 목록을 펴지 않고 바로 넘긴다. macOS 의 고르개는 위아래 화살표에 목록부터 편다. */
	function step(event: KeyboardEvent) {
		const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];
		if (!large || !by || !selected || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		event.preventDefault();
		const next = choices[choices.indexOf(selected) + by];
		if (next) choose(next.id);
	}

	/** 항목이 「슬라이드 N」으로 시작하므로 숫자 키 입력은 해당 슬라이드로 직접 옮긴다. */
	function stepStop(event: KeyboardEvent) {
		if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		if (!/^[0-9]$/.test(event.key)) {
			if (!['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) resetTyped();
			return;
		}
		const { target, state } = advanceSlideKey(places, total, stop, event.key, typedState);
		clearTimeout(typedTimer);
		typedState = state;
		typedTimer = state ? setTimeout(resetTyped, 600) : undefined;
		if (target === null) return;
		event.preventDefault();
		jump(target);
	}
</script>

{#snippet selector()}
	<label class={large ? 'max-sm:flex-1' : 'max-sm:order-1 max-sm:flex-[1_1_7.5rem]'}>테마
		<NativeSelect aria-label="테마 선택" class={large ? 'w-56 max-sm:w-auto max-sm:flex-1' : 'w-36 max-sm:w-auto max-sm:flex-1'} onkeydown={step} disabled={!choices.length} value={selected?.id} onchange={(e) => choose(e.currentTarget.value)}>
			{#each choices as theme (theme.id)}<option value={theme.id}>{optionName(theme)}</option>{/each}
		</NativeSelect>
	</label>
{/snippet}

<!-- 휴대폰에서는 보기 방식을 테마 고르개와 한 줄에 두어 견본이 첫 화면에 들게 한다. 초점도 보이는 차례로 간다 -->
<Toolbar wrap {status} bind:height bind:element={toolbarElement} class={large ? undefined : 'max-sm:[reading-flow:flex-visual] max-sm:[&>[role=status]]:order-4'}
	endClass={'max-w-full flex-wrap gap-y-1.5 ' + (large ? 'max-[23rem]:gap-x-2 max-sm:w-full max-sm:shrink max-sm:justify-between' : 'max-sm:contents')}>
	{#if large}
		<div class="flex min-w-0 items-center gap-1 max-sm:w-full">
			{@render selector()}
			{#if selected}{@render copyButton(selected)}{/if}
			{#if canFind && toggleFind}
				<Button variant="ghost" size="icon" bind:ref={findButton} class="[@media(hover:none)]:min-w-11"
					aria-label="테마 찾기" aria-expanded={finding} onclick={toggleFind}><Search /></Button>
			{/if}
		</div>
		<!-- 넓은 창에서는 슬라이드가 창의 높이를 다 쓴다. 고르개를 그 아래에 두면 요약이 판정 줄에 가린다 -->
		<div class="max-xl:hidden empty:hidden">{@render options()}</div>
	{:else}
		<label class="max-sm:flex-[1_1_9rem]">덱
			<NativeSelect aria-label="비교할 덱" aria-describedby={usable ? hint : undefined} title={selectedDeckTitle}
				class={usable ? 'w-32 max-sm:w-auto max-sm:flex-1' : 'w-44 max-sm:w-auto max-sm:flex-1'} value={deck} onchange={(e) => update({ deck: e.currentTarget.value, stop: '0' })}>
				<option value="">테마 견본 덱</option>
				{#if deck && !decks.some((d) => d.id === deck)}<option value={deck}>{deck}</option>{/if}
				{#each deckOptions as choice (choice.id)}
					{#key choice.label}<option value={choice.id}>{choice.label}</option>{/key}
				{/each}
			</NativeSelect>
		</label>
		{#if usable}<p id={hint} class="w-28 text-2xs/3.5 text-balance text-muted-foreground max-sm:order-1 max-sm:w-full">덱을 고르면 그 덱에 쓸 수 있습니다</p>{/if}
		<label>묶음
			<NativeSelect aria-label="묶음" class="w-36 max-sm:w-24" value={set} onchange={(e) => update({ set: e.currentTarget.value, theme: null, other: null })}>
				<option value="">전체</option>
				{#each sets as id (id)}
					{@const name = directory?.sets.find((set) => set.id === id)?.name ?? id}
					<!-- Chrome은 있던 option의 글자만 바뀌면 칸 폭을 다시 재지 않는다. 이름이 도착하면 option을 새로 만든다. -->
					{#key name}<option value={id}>{name}</option>{/key}
				{/each}
			</NativeSelect>
		</label>
		{@render selector()}
		{#if pair && other}
			<label class="max-sm:order-1 max-sm:flex-[1_1_7.5rem]">상대
				<NativeSelect aria-label="상대 테마" class="w-36 max-sm:w-auto max-sm:flex-1" value={other.id} onchange={(e) => update({ other: e.currentTarget.value })}>
					{#each choices.filter((theme) => theme !== selected) as theme (theme.id)}
						<option value={theme.id}>{optionName(theme)}</option>
					{/each}
				</NativeSelect>
			</label>
		{/if}
	{/if}
	{#snippet end()}
		<div class={['flex min-w-0 items-center gap-1 max-sm:w-full', !large && 'max-sm:order-3']} role="group" aria-label="장면">
			<!-- design-lint: arrow-only — 이전 장면 -->
			<Button variant="outline" size="icon" class={stepButton} aria-label="이전 장면" disabled={stop <= 0} onclick={() => jump(stop - 1)}><Left /></Button>
			<NativeSelect aria-label="장면 선택" class={[large ? 'w-52' : 'w-48', 'max-sm:min-w-0 max-sm:flex-1 tabular-nums']}
				disabled={!total} value={stop} onkeydown={stepStop} onblur={resetTyped} onchange={(e) => { resetTyped(); jump(Number(e.currentTarget.value)); }}>
				{#if !total}<option value={0}>장면 없음</option>{/if}
				{#each Array.from({ length: total }, (_, i) => i) as i (i)}<option value={i}>{optionLabel(places?.[i] ?? null, i, total)}</option>{/each}
			</NativeSelect>
			<!-- design-lint: arrow-only — 다음 장면 -->
			<Button variant="outline" size="icon" class={stepButton} aria-label="다음 장면" disabled={stop >= total - 1} onclick={() => jump(stop + 1)}><Right /></Button>
		</div>
		{#if large}
			{#if deck}
				<div role="group" aria-label="보는 기준" class="flex gap-1 max-sm:w-full max-sm:*:flex-1">
					<ToggleButton pressed={applying} onclick={() => update({ basis: null })}>내 덱에 적용한 결과</ToggleButton>
					<ToggleButton pressed={!applying} onclick={() => update({ basis: 'theme' })}>테마 자체</ToggleButton>
				</div>
			{/if}
			<ToggleButton pressed={inspecting} onclick={() => update({ inspect: inspecting ? null : '1' })}><Ruler />여백·글꼴 검사</ToggleButton>
			<Button variant="outline" id="close-stage" class="max-sm:ml-auto" onclick={close}><X />닫기</Button>
		{:else}
			<div role="group" aria-label="보기 방식" class="flex gap-1 max-sm:order-2">
				<ToggleButton class={viewButton} pressed={!pair && !detail} onclick={() => update({ view: 'grid', theme: selected?.id ?? null })}><Grid class={iconic} />격자</ToggleButton>
				<ToggleButton class={viewButton} pressed={pair} onclick={() => update({ view: 'pair', theme: selected?.id ?? null, other: other?.id ?? null })}><Columns class={iconic} />나란히</ToggleButton>
				<ToggleButton class={viewButton} pressed={detail} onclick={() => update({ view: 'detail', theme: selected?.id ?? null })}><Layers class={iconic} />상세</ToggleButton>
			</div>
		{/if}
	{/snippet}
</Toolbar>

<style>
	label { display: flex; align-items: center; gap: 0.5rem; min-width: 0; max-width: 100%; font-weight: 500; }
</style>
