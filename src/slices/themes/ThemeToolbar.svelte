<!-- 비교할 덱·묶음·테마·정지 자리와 보기 방식을 고른다. 고른 값은 모두 주소에 있고, 이 줄은 바꾸라고 알리기만 한다. -->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import Columns from '@lucide/svelte/icons/columns-2';
	import Grid from '@lucide/svelte/icons/grid-2x2';
	import Left from '@lucide/svelte/icons/chevron-left';
	import Right from '@lucide/svelte/icons/chevron-right';
	import X from '@lucide/svelte/icons/x';
	import NativeSelect from '$hub-ui/parts/NativeSelect.svelte';
	import ToggleButton from '$hub-ui/parts/ToggleButton.svelte';
	import Toolbar from '$hub-ui/parts/Toolbar.svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { comparison } from './comparison.client.ts';
	import type { Directory } from './comparison.svelte.ts';
	import type { ThemeMeta } from './theme.wire.ts';

	let { selection, themes, directory, decks, deck, set, pair, large, total, stop, caption, usable, status, update, choose, jump, close, copyButton }: {
		selection: ReturnType<typeof comparison>;
		themes: ThemeMeta[];
		directory: Directory | null;
		decks: { id: string; title: string }[];
		deck: string; set: string; pair: boolean; large: boolean;
		total: number; stop: number; caption: (index: number) => string;
		/** 견본을 보고 있고, 덱을 고르면 그 덱의 테마를 바꿀 수 있다 */
		usable: boolean;
		status: string;
		update: (patch: Record<string, string | null>) => void;
		choose: (id: string) => void;
		jump: (index: number) => void;
		close: () => void;
		copyButton: Snippet<[ThemeMeta]>;
	} = $props();
	const { selected, other, choices } = $derived(selection);
	const hint = $props.id();
	const sets = $derived([...new Set(themes.flatMap((theme) => theme.set ? [theme.set] : []))]);

	/** 크게 보며 앞뒤 테마를 견줄 때 목록을 펴지 않고 바로 넘긴다. macOS 의 고르개는 위아래 화살표에 목록부터 편다. */
	function step(event: KeyboardEvent) {
		const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];
		if (!large || !by || !selected || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
		event.preventDefault();
		const next = choices[choices.indexOf(selected) + by];
		if (next) choose(next.id);
	}
</script>

{#snippet selector()}
	<label>테마
		<NativeSelect aria-label="테마 선택" class={large ? 'w-56' : 'w-36 max-sm:w-32'} onkeydown={step} disabled={!choices.length} value={selected?.id} onchange={(e) => choose(e.currentTarget.value)}>
			{#each choices as theme (theme.id)}<option value={theme.id}>{theme.name}</option>{/each}
		</NativeSelect>
	</label>
{/snippet}

<Toolbar wrap {status} endClass="max-w-full flex-wrap gap-y-1.5 max-[23rem]:gap-x-2">
	{#if large}
		<div class="flex min-w-0 items-center gap-1">
			{@render selector()}
			{#if selected}{@render copyButton(selected)}{/if}
		</div>
	{:else}
		<label>덱
			<NativeSelect aria-label="비교할 덱" aria-describedby={usable ? hint : undefined} class={usable ? 'w-32' : 'w-44'} value={deck} onchange={(e) => update({ deck: e.currentTarget.value, stop: '0' })}>
				<option value="">테마 견본 덱</option>
				{#if deck && !decks.some((d) => d.id === deck)}<option value={deck}>{deck}</option>{/if}
				{#each decks as choice (choice.id)}<option value={choice.id}>{choice.title || choice.id}</option>{/each}
			</NativeSelect>
		</label>
		{#if usable}<p id={hint} class="w-28 text-2xs/3.5 text-balance text-muted-foreground">덱을 고르면 그 덱에 쓸 수 있습니다</p>{/if}
		<label>묶음
			<NativeSelect aria-label="묶음" class="w-36 max-sm:w-32" value={set} onchange={(e) => update({ set: e.currentTarget.value, theme: null, other: null })}>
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
			<label>상대
				<NativeSelect aria-label="상대 테마" class="w-36 max-sm:w-32" value={other.id} onchange={(e) => update({ other: e.currentTarget.value })}>
					{#each choices.filter((theme) => theme !== selected) as theme (theme.id)}
						<option value={theme.id}>{theme.name}</option>
					{/each}
				</NativeSelect>
			</label>
		{/if}
	{/if}
	{#snippet end()}
		<div class="flex items-center gap-1" role="group" aria-label="장면">
			<!-- design-lint: arrow-only — 이전 장면 -->
			<Button variant="outline" size="icon" aria-label="이전 장면" disabled={stop <= 0} onclick={() => jump(stop - 1)}><Left /></Button>
			<NativeSelect aria-label="장면 선택" class="w-30 tabular-nums" disabled={!total} value={stop} onchange={(e) => jump(Number(e.currentTarget.value))}>
				{#if !total}<option value={0}>장면 없음</option>{/if}
				{#each Array.from({ length: total }, (_, i) => i) as i (i)}<option value={i}>{caption(i)} / {total}</option>{/each}
			</NativeSelect>
			<!-- design-lint: arrow-only — 다음 장면 -->
			<Button variant="outline" size="icon" aria-label="다음 장면" disabled={stop >= total - 1} onclick={() => jump(stop + 1)}><Right /></Button>
		</div>
		{#if large}
			<Button variant="outline" id="close-stage" onclick={close}><X />닫기</Button>
		{:else}
			<div role="group" aria-label="비교 방식" class="flex gap-1">
				<ToggleButton pressed={!pair} onclick={() => update({ view: 'grid', theme: selected?.id ?? null })}><Grid />격자</ToggleButton>
				<ToggleButton pressed={pair} onclick={() => update({ view: 'pair', theme: selected?.id ?? null, other: other?.id ?? null })}><Columns />나란히</ToggleButton>
			</div>
		{/if}
	{/snippet}
</Toolbar>

<style>
	label { display: flex; align-items: center; gap: 0.5rem; min-width: 0; max-width: 100%; font-weight: 500; }
</style>
