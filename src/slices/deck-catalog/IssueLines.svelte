<!--
	덱에서 찾은 것(경고나 읽지 못한 까닭)의 줄. 줄마다 규칙 이름(고정폭)과 글을 둔다. 규칙 이름은 그 종류의 색(경고, 오류)이고
	글은 보조 글의 색이다. 긴 글은 두 줄에서 자르고 전체를 title 로 보인다.
-->
<script lang="ts">
	let {
		issues,
		tone
	}: {
		issues: readonly { rule: string; path: string; message: string }[];
		/** 규칙 이름의 색. 경고는 warning, 읽지 못한 덱의 오류는 destructive */
		tone: 'warning' | 'destructive';
	} = $props();
</script>

<ul class="flex min-w-0 flex-col gap-0.5">
	{#each issues as issue, index (`${index} ${issue.rule} ${issue.path}`)}
		<li class="flex min-w-0 items-baseline gap-2 text-2xs" data-testid="deck-issue">
			<code class={['shrink-0 font-mono', tone === 'warning' ? 'text-warning' : 'text-destructive']}>{issue.rule}</code>
			<span class="line-clamp-2 min-w-0 text-pretty text-muted-foreground" title={issue.message}>{issue.message}</span>
		</li>
	{/each}
</ul>
