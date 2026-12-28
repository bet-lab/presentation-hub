<!-- 비교에서 펼쳤을 때만 읽는다. 합칠 범위는 요청 목록이 아니라 비교가 알려 준 파일 그대로다. -->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { statusNames } from './list.client.ts';
	import { groupName, placeName } from './place.client.ts';
	import { parseRequestPath } from './request.wire.ts';
	import { readList, requestsUrl, type RequestRow } from './response.client.ts';

	let { workspace, files }: { workspace: string; files: readonly string[] } = $props();
	const items = $derived(files.map((file) => ({ file, location: parseRequestPath(file) })));
	let rows = $state.raw<ReadonlyMap<string, RequestRow>>();
	let failed = $state(false);
	const entries = $derived(items.map(({ file, location }) => ({
		file, location, row: rows?.get(file),
		query: location && new URLSearchParams({ request: location.id, deck: location.deck ?? '' })
	})));

	$effect(() => {
		rows = undefined;
		failed = false;
		if (!items.some((item) => item.location)) return;
		const controller = new AbortController();
		const name = workspace;
		const url = requestsUrl(resolve('/').slice(0, -1), name);
		void fetch(url, { signal: controller.signal, cache: 'no-store', redirect: 'error' })
			.then(async (response) => response.ok ? readList(response, name, []) : null)
			.then((list) => {
				if (controller.signal.aborted) return;
				if (list) rows = new Map(list.requests.map((row) => [row.file, row]));
				else failed = true;
			}).catch(() => { if (!controller.signal.aborted) failed = true; });
		return () => controller.abort();
	});
</script>

<ul class="mt-1.5 grid divide-y wrap-anywhere">
	{#each entries as { file, location, row, query } (file)}
		<li class="min-w-0 py-2">
			{#if query && row?.request}
				<a class="grid min-w-0 gap-1 rounded-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
					href={resolve(`/(hub)/w/[name]/requests?${query}`, { name: workspace })}>
					<span class="font-semibold text-selected underline underline-offset-4">요청 · {statusNames[row.request.status]}</span>
					<span class="line-clamp-2 text-xs">{row.request.text}</span>
					<span class="line-clamp-2 text-muted-foreground">{groupName(row)} · {placeName(row)}</span>
				</a>
			{:else if location}
				<span class="font-medium">{location.deck ?? '공용'} · 요청</span>
				<span class="block text-muted-foreground">{failed || row ? '내용을 읽지 못했습니다.' : rows ? '현재 실험의 요청 목록에 없습니다.' : '요청을 읽고 있습니다.'}</span>
			{:else}
				<span class="font-medium">{file.split('/').at(-1)}</span>
			{/if}
			{#if location || file.includes('/')}
				<details class="mt-1 text-muted-foreground">
					<summary class="cursor-pointer hover:text-foreground [@media(hover:none)]:min-h-11 [@media(hover:none)]:content-center">파일 경로</summary>
					<code>{file}</code>
				</details>
			{/if}
		</li>
	{/each}
</ul>
