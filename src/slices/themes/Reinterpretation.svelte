<script lang="ts">
	import type { ThemeMeta } from './theme.wire.ts';
	let { theme }: { theme: ThemeMeta } = $props();
	const labels = { take: '유지', change: '변경', drop: '제외' };
</script>

<section data-table class="min-w-0" aria-label="재해석 표">
	<h2 class="mb-2 text-sm font-semibold">재해석 표</h2>
	<table class="w-full table-fixed text-left text-xs">
		<thead class="border-y bg-muted text-2xs">
			<tr><th class="w-14">판단</th><th>출처</th><th>테마에 반영한 내용</th><th>이유</th></tr>
		</thead>
		<tbody>
			{#each theme.reinterpret as row, i (i)}
				<tr class="border-b align-top">
					<th scope="row" class="font-semibold">{labels[row.how]}</th>
					<td class="text-muted-foreground">{row.from}</td>
					<td class="font-medium">{row.ours || '반영하지 않음'}</td>
					<td>{row.why}</td>
				</tr>
			{/each}
		</tbody>
	</table>
</section>

<style>
	section { container-type: inline-size; }
	td, th { padding: 0.5rem; text-wrap: pretty; }
	@container (max-width: 47rem) {
		thead { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow: hidden; }
		tbody tr { display: grid; grid-template-columns: auto 1fr; gap: 0.25rem 0.75rem; padding: 0.75rem 0; }
		tbody { display: block; border-top: 1px solid var(--border); }
		th, td { padding: 0; }
		td { grid-column: 2; }
	}
</style>
