<!-- 고른 버전을 삭제하면 짝에 생기는 일. -->
<script lang="ts">
	import { Button } from '$hub-ui/ui/button/index.ts';
	import type { EditorView } from './editor.client.ts';
	import type { TakeMarking } from './take-marks.svelte.ts';
	import { numbers, pairNames, type RemovalRow } from './take-removal.client.ts';

	let { view, row, marks }: { view: EditorView; row: RemovalRow; marks: TakeMarking } = $props();
	const free = $derived(row.split.filter(({ stays }) => !stays));
	const kept = $derived(row.split.filter(({ stays }) => stays));
</script>

{#if row.with.length || row.split.length}
	<div class="grid gap-1 text-muted-foreground" data-removal-note>
		{#if row.with.length}<p>{row.gone.length ? `삭제하면 짝인 ${numbers(row.with)}도 함께 바뀝니다.` : `삭제하면 짝인 ${numbers(row.with)}과 함께 바뀝니다.`}</p>{/if}
		{#if free.length}
			<p class="flex flex-wrap items-center gap-x-2">
				<span>짝인 {pairNames(free)} 버전은 고르지 않았습니다. 그대로 두면 짝이 풀립니다.</span>
				<Button variant="outline" size="sm" class="[@media(hover:none)]:min-h-11" disabled={!view.writable}
					onclick={() => { for (const { segment, take } of free) marks.toggle(segment, take); }}>짝도 고르기</Button>
			</p>
		{/if}
		{#if kept.length}<p>짝인 {pairNames(kept)} 버전은 그 슬라이드에 남길 버전이라 함께 고를 수 없습니다. 삭제하면 짝이 풀립니다.</p>{/if}
	</div>
{/if}
