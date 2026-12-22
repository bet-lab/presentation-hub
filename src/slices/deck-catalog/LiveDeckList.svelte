<!-- 첫 문서가 빌드보다 먼저 왔을 때만 기다린다. 세대를 받은 뒤의 목록 조회와 구독은 DeckList 한 곳에서 맡는다. -->
<script lang="ts">
	import { untrack, type ComponentProps } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import DeckList from './DeckList.svelte';
	import DeckSkeleton from './DeckSkeleton.svelte';
	import DeckToolbar from './DeckToolbar.svelte';
	import { DeckQuery, FORM_VIEW, ListForm, QUERY_VIEW } from './list-view.values.ts';

	let { summary, ...props }: Omit<ComponentProps<typeof DeckList>, 'generation' | 'firstSkeleton' | 'source'> & {
		summary: { readonly current: { id: string | null } | null; readonly pending: boolean; retry(): void };
	} = $props();
	const firstSkeleton = untrack(() => summary.pending);
	const form = $derived(ListForm.of(props.view.get(FORM_VIEW)));
	const query = $derived(DeckQuery.of(props.view.get(QUERY_VIEW)));
</script>

{#if summary.current}
	<DeckList {...props} source="live" {firstSkeleton} generation={summary.current.id} />
{:else}
	<DeckToolbar {query} {form} count={null} />
	{#if summary.pending}
		<DeckSkeleton {form} live={true} />
	{:else}
		<div class="flex flex-col items-center gap-3 px-page py-16">
			<p role="alert" class="text-sm font-semibold">덱 목록을 준비하지 못했습니다.</p>
			<Button variant="outline" onclick={summary.retry}>다시 하기</Button>
		</div>
	{/if}
{/if}
