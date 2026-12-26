<script lang="ts">
	import type { CleanupEntry } from './sync-status.wire.ts';

	let { entries }: { entries: CleanupEntry[] } = $props();

	const categories = { 'trash-ref': '버린 실험', generation: '빌드 결과', cache: '임시 파일', media: '그림·영상' };
	const date = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', dateStyle: 'medium' });
	const time = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', timeStyle: 'medium', hourCycle: 'h23' });
</script>

{#if entries.length === 0}
	<p class="py-2 text-muted-foreground">아직 삭제한 항목이 없습니다.</p>
{:else}
	<p class="mb-2 text-muted-foreground">이 기기에서 삭제한 항목 {entries.length}개 · 한국 시간</p>
	<table aria-label="자동 정리 기록" class="w-full table-fixed text-left text-xs">
		<thead class="border-y bg-muted/50">
			<tr>
				<th scope="col" class="w-20 px-2 py-2 break-keep">종류</th>
				<th scope="col" class="px-2 py-2">이름</th>
				<th scope="col" class="w-26 px-2 py-2 break-keep sm:w-32">삭제 일시</th>
			</tr>
		</thead>
		<tbody class="divide-y border-b align-top">
			{#each entries as { category, name, deletedAt }, index (index)}
				<tr>
					<td class="px-2 py-2 break-keep">{categories[category]}</td>
					<td class="px-2 py-2 wrap-anywhere"><bdi class="font-mono">{name}</bdi></td>
					<td class="px-2 py-2 tabular-nums">
						<time datetime={deletedAt}><span class="block whitespace-nowrap">{date.format(new Date(deletedAt))}</span><span class="block whitespace-nowrap">{time.format(new Date(deletedAt))}</span></time>
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
{/if}
