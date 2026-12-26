<!-- 그림이 하나도 없는 참고는 격자를 채우지 않게 한 줄로 접고, 펼치면 제목만 늘어놓는다. 그림이 있는 결과가 없을 때는 펼쳐 둔다. -->
<script lang="ts">
	import type { Tile } from './browser.client.ts';

	let { entries, selected, open = $bindable(), alone, state, choose }: {
		entries: Tile[]; selected: string | undefined; open: boolean; alone: boolean;
		/** 제목 옆에 적을 판정과 저장 상태. */
		state: (entry: Tile) => string; choose: (entry: Tile) => void;
	} = $props();
</script>

<details data-blank open={open || alone} ontoggle={(event) => { if (!alone) open = event.currentTarget.open; }}>
	<summary class="cursor-pointer py-1 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [@media(hover:none)]:py-3">그림 없는 참고 {entries.length}개</summary>
	<ul class="grid grid-cols-[repeat(auto-fill,minmax(min(100%,18rem),1fr))] gap-x-4 border-t border-border pt-1">
		{#each entries as entry (entry.key)}
			<li class="min-w-0">
				<button type="button" data-entry={entry.item.id} data-key={entry.member ? entry.key : undefined} aria-pressed={selected === entry.key}
					onclick={() => choose(entry)}
					class="w-full cursor-pointer px-2 py-1 text-left hover:bg-muted aria-pressed:bg-accent aria-pressed:font-semibold focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring [@media(hover:none)]:min-h-11">
					{entry.item.title}{#if state(entry)}<span class="font-normal text-muted-foreground"> · {state(entry)}</span>{/if}
				</button>
			</li>
		{/each}
	</ul>
</details>
