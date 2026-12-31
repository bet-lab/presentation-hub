<!-- 목록에서는 거르기 전의 열린 요청을, 저장한 자리에서는 그 한 건을 먼저 보여 준다. -->
<script lang="ts">
	import RequestCopy from './RequestCopy.svelte';
	import type { RequestRow } from './request.client.ts';

	let { workspace, open, list = false, current, disabled = false }: {
		workspace: string | null;
		open: readonly RequestRow[];
		list?: boolean;
		disabled?: boolean;
		/** 참고에서 방금 남긴 요청은 같은 작업 공간의 전체 복사와 나란히 둔다. */
		current?: RequestRow;
	} = $props();
	const single = $derived(list ? undefined : current ?? open[0]);
</script>

<div class={list ? 'flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-md border bg-muted px-3 py-2' : 'space-y-2'} data-request-ask>
	<div class={list ? 'min-w-0 break-keep' : 'space-y-1 rounded-md bg-muted px-3 py-2 break-keep'}>
		{#if !list}<strong>에이전트에게 전달해 주세요</strong>{/if}
		<p class={['text-pretty', !list && 'text-muted-foreground']}>요청을 복사해 에이전트 대화에 붙여 넣어야 작업이 시작됩니다.</p>
	</div>
	<div class="flex min-w-0 flex-wrap gap-2">
		{#if single}<RequestCopy {workspace} rows={[single]} primary {disabled} />{/if}
		{#if list || open.length > 1}<RequestCopy {workspace} rows={open} all {disabled} />{/if}
	</div>
</div>
