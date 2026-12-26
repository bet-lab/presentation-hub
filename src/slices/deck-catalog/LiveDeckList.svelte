<!-- 첫 문서가 빌드보다 먼저 왔을 때만 기다린다. 세대를 받은 뒤의 목록 조회와 구독은 DeckList 한 곳에서 맡는다. -->
<script lang="ts">
	import { untrack, type ComponentProps } from 'svelte';
	import LoadFailure from '$hub-ui/parts/LoadFailure.svelte';
	import DeckList from './DeckList.svelte';
	import DeckSkeleton from './DeckSkeleton.svelte';
	import DeckToolbar from './DeckToolbar.svelte';
	import { preferredForm } from './list-form.client.ts';
	import { DeckQuery, FORM_VIEW, ListForm, QUERY_VIEW } from './list-view.values.ts';

	let { summary, ...props }: Omit<ComponentProps<typeof DeckList>, 'generation' | 'firstSkeleton'> & {
		summary: { readonly current: { id: string | null } | null; readonly pending: boolean; retry(): void };
	} = $props();
	const firstSkeleton = untrack(() => summary.pending);
	const form = $derived(ListForm.of(props.view.get(FORM_VIEW) ?? preferredForm(props.rememberedForm).search));
	const query = $derived(DeckQuery.of(props.view.get(QUERY_VIEW)));
</script>

{#if summary.current}
	<DeckList {...props} {firstSkeleton} generation={summary.current.id} />
{:else}
	<DeckToolbar {query} {form} count={null} live />
	{#if summary.pending}
		<DeckSkeleton {form} live={true} />
	{:else}
		<LoadFailure message="덱 목록을 불러오지 못했습니다." retry={summary.retry} />
	{/if}
{/if}
