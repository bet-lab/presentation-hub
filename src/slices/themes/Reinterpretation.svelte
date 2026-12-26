<!-- 출처에서 무엇을 가져오고 바꾸고 뺐는지 적은 표. 값과 주소가 많아 접어 두고, 근거를 찾는 사람만 편다. -->
<script lang="ts">
	import type { ThemeMeta } from './theme.wire.ts';
	let { theme }: { theme: ThemeMeta } = $props();
	const labels = { take: '유지', change: '변경', drop: '제외' };
</script>

<details data-table class="min-w-0">
	<summary class="w-fit cursor-pointer rounded-sm font-medium focus-visible:outline-2 focus-visible:outline-ring [@media(hover:none)]:py-3">이 테마를 만든 근거</summary>
	<table class="mt-2 w-full table-fixed text-left text-xs">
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
</details>

<style>
	details { container-type: inline-size; }
	td, th { padding: 0.5rem; text-wrap: balance; }
	@container (max-width: 47rem) {
		thead { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); overflow: hidden; }
		tbody tr { display: grid; grid-template-columns: auto 1fr; gap: 0.25rem 0.75rem; padding: 0.75rem 0; }
		tbody { display: block; border-top: 1px solid var(--border); }
		th, td { padding: 0; }
		td { grid-column: 2; }
	}
</style>
