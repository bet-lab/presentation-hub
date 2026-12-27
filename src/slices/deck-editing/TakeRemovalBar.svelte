<!-- 고른 버전을 모아 한 번에 삭제하는 줄. -->
<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import Trash from '@lucide/svelte/icons/trash-2';
	import type { EditorView } from './editor.client.ts';
	import type { TakeMarking } from './take-marks.svelte.ts';
	import { numbers, type RemovalRow } from './take-removal.client.ts';

	let { view, marks, remove, go }: {
		view: EditorView; marks: TakeMarking;
		remove(event: MouseEvent): void;
		/** 그 슬라이드로 간다 */
		go(segment: string): void;
	} = $props();
	const plan = $derived(marks.plan);
	const count = $derived(plan?.gone.length ?? 0);
	const rows = $derived([...plan?.rows ?? []]);
	const numberOf = $derived(new Map(view.deck.segments.map(({ id }, index) => [id, index + 1])));
	const places = (some: (row: RemovalRow) => boolean) => numbers(rows.filter(([, row]) => some(row)).map(([id]) => numberOf.get(id) ?? 0));
	const slides = $derived(places(({ gone }) => gone.length > 0));
	const swapped = $derived(places(({ next }) => next !== null));
	const split = $derived(numbers(rows.flatMap(([id, row]) => row.split.length ? [numberOf.get(id) ?? 0, ...row.split.filter(({ lone }) => lone).map(({ number }) => number)] : [])));
	const open = $derived(rows.filter(([, row]) => row.open).map(([id]) => id));
	const tall = '[@media(hover:none)]:min-h-11';
</script>

<div class="removal flex flex-wrap items-center gap-2 border-t bg-background px-3 py-2" data-removal>
	<p role="status" class="min-w-0">
		{#if count}
			<strong class="font-semibold tabular-nums">버전 {count}개를 골랐습니다.</strong>
			<span class="inline-block text-muted-foreground tabular-nums">{slides} 슬라이드</span>
			{#if open.length}
				<span class="inline-block text-warning tabular-nums">{places((row) => row.open)}에서 대신 쓸 버전을 정하세요.</span>
			{:else}
				{#if swapped}<span class="inline-block text-muted-foreground tabular-nums">· {swapped}은 쓰는 버전이 바뀝니다</span>{/if}
				{#if split}<span class="inline-block text-muted-foreground tabular-nums">· {split}의 짝이 풀립니다</span>{/if}
			{/if}
		{:else}
			<span class="text-muted-foreground">삭제할 버전을 고르세요. 모아서 한 번에 삭제합니다.</span>
		{/if}
	</p>
	<div class="ml-auto flex items-center gap-2">
		{#if open.length}<Button variant="outline" class={tall} onclick={() => go(open[0])}>{numberOf.get(open[0])}번으로 가기</Button>{/if}
		{#if count}<Button variant="ghost" class={tall} onclick={marks.clear}>모두 해제</Button>{/if}
		<Button variant="destructive" class={tall} disabled={!count || !view.writable || open.length > 0} onclick={remove} data-remove-marked><Trash aria-hidden="true" />{count ? `버전 ${count}개 삭제` : '삭제'}</Button>
	</div>
</div>

<style>
	@media (max-width: 46rem) { .removal { position: sticky; bottom: 0; } }
</style>
