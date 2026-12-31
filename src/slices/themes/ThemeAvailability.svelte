<!-- 실험 관리 창을 닫은 뒤에도 같은 이름의 다른 판을 라이브 후보로 보지 않는다. -->
<script lang="ts">
	import { resolve } from '$app/paths';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { catalogOf, readJson } from './comparison.client.ts';

	let { workspace, theme, tag, deck, stop, manage }: {
		workspace: string; theme: string; tag: string; deck: string; stop: number;
		manage: (trigger: HTMLElement, closed: () => void) => void;
	} = $props();

	let revision = $state(0);
	let live = $state<'waiting' | 'same' | 'different' | 'missing' | 'unknown'>('waiting');
	const href = $derived(resolve('/(hub)/(live)/themes') + '?' + new SvelteURLSearchParams({
		theme, candidate: tag.slice(1, -1), ...(deck && { deck }), stop: String(stop), large: '1'
	}));

	$effect(() => {
		void revision;
		const request = new AbortController();
		const id = theme;
		const expected = tag;
		live = 'waiting';
		void readJson('/api/themes', request.signal).then(catalogOf).then((catalog) => {
			if (request.signal.aborted) return;
			const found = catalog.folderTags?.find((entry) => entry.id === id);
			live = !found ? 'missing' : found.tag === expected && catalog.themes.some((entry) => entry.id === id) ? 'same' : 'different';
		}).catch(() => { if (!request.signal.aborted) live = 'unknown'; });
		return () => request.abort();
	});
</script>

<div class="flex min-w-0 basis-full flex-wrap items-center gap-2 text-xs break-keep wrap-anywhere" data-availability>
	<p role="status">
		{#if live === 'same'}‘{workspace}’ 실험과 라이브에서 같은 후보를 쓸 수 있습니다.
		{:else if live === 'missing'}‘{workspace}’ 실험에 저장한 후보가 아직 라이브에 없습니다.
		{:else if live === 'different'}‘{workspace}’ 실험과 라이브의 테마가 서로 다릅니다.
		{:else if live === 'unknown'}라이브에서 이 후보를 쓸 수 있는지 확인하지 못했습니다.
		{:else}라이브에 같은 후보가 있는지 확인하고 있습니다.{/if}
	</p>
	{#if live === 'same'}
		<Button variant="outline" {href} class="[@media(hover:none)]:min-h-11">라이브에서 확인</Button>
	{:else if live === 'unknown'}
		<Button variant="outline" onclick={() => revision++} class="[@media(hover:none)]:min-h-11">다시 확인</Button>
	{:else if live !== 'waiting'}
		<Button variant="outline" class="[@media(hover:none)]:min-h-11" onclick={(event) => manage(event.currentTarget, () => revision++)}>실험 반영 검토</Button>
	{/if}
</div>
