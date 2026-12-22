<script lang="ts">
	import type { ThemeMeta } from './theme.wire.ts';
	let { theme }: { theme: ThemeMeta } = $props();
	let scroller: HTMLElement;
	let pane = $state(0);
	let content = $state(0);
	// 넘치는 표만 Tab으로 찾아 위아래로 스크롤한다.
	$effect(() => {
		if (content > pane) scroller.tabIndex = 0;
		else scroller.removeAttribute('tabindex');
	});
	const labels = { take: '유지', change: '변경', drop: '제외' };
</script>

<section data-table bind:clientHeight={pane} bind:this={scroller} class="min-w-0 focus-visible:outline-2 focus-visible:outline-ring" aria-label="재해석 표">
	<div bind:offsetHeight={content}>
		<h2 class="mb-2 text-sm font-semibold">재해석 표</h2>
		{#if theme.reinterpret.length === 0}
			<p class="text-muted-foreground">기록한 재해석이 없습니다.</p>
		{:else}
		<table class="w-full table-fixed text-left text-xs">
			<thead class="border-y bg-muted text-2xs">
				<tr><th class="w-14">판단</th><th>출처</th><th>테마에 반영한 내용</th><th>이유</th></tr>
			</thead>
			<tbody>
				{#each theme.reinterpret as row, i (i)}
					{@const ref = row.from.match(/^item:[a-z0-9/-]+(?=\. )/u)?.[0]}
					<tr class="border-b align-top">
						<th scope="row" class="font-semibold">{labels[row.how]}</th>
						<td class="text-muted-foreground">
							{#if ref}<span class="block text-2xs">{ref}</span>{row.from.slice(ref.length + 2)}
							{:else}{row.from}{/if}
						</td>
						<td class="font-medium">{row.ours || '반영하지 않음'}</td>
						<td>{row.why}</td>
					</tr>
				{/each}
			</tbody>
		</table>
		{/if}
	</div>
</section>

<style>
	section { container-type: inline-size; }
	td, th { padding: 0.5rem; text-wrap: balance; }
	@container (max-width: 47rem) {
		thead { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow: hidden; }
		tbody tr { display: grid; grid-template-columns: auto 1fr; gap: 0.25rem 0.75rem; padding: 0.75rem 0; }
		tbody { display: block; border-top: 1px solid var(--border); }
		th, td { padding: 0; }
		td { grid-column: 2; }
	}
</style>
