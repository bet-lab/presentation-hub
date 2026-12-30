<!-- 화면을 열 때 구독 하나를 만들고, 상세가 닫혀도 대상별로 작성하던 글을 보존한다. -->
<script lang="ts">
	import { type Snippet, untrack } from 'svelte';
	import { resolve } from '$app/paths';
	import { SvelteURLSearchParams } from 'svelte/reactivity';
	import { createRequestClient, type KeepDrafts, type OpenEvents, type RequestClient, type RequestState } from './request.client.ts';
	import { formatReference, type ReferenceTargetJson } from './request.wire.ts';
	import type { ReferenceDraft, RequestPicture } from './reference-request.client.ts';
	import type { ReferenceSet } from './new-reference.client.ts';
	import NewReference from './NewReference.svelte';
	import ReferenceRequest from './ReferenceRequest.svelte';

	let { workspace, query, keepDrafts, openEvents, children }: {
		workspace: string | null; query: string; keepDrafts: KeepDrafts; openEvents: OpenEvents;
		children: Snippet<[Snippet<[ReferenceTargetJson, boolean | null, RequestPicture | undefined]>, Snippet<[readonly ReferenceSet[] | null, string | undefined]>]>;
	} = $props();
	const params = $derived(new SvelteURLSearchParams(query));
	let client = $state.raw<RequestClient>();
	let snapshot = $state.raw<RequestState>();
	const drafts = new Map<string, ReferenceDraft>();
	untrack(() => keepDrafts)({
		// 커밋과 겹쳐 실패한 조회도 잠긴 것으로 온다. 풀려도 알림이 없으므로 풀릴 때까지 확인한다.
		get held() { return snapshot?.held === true; },
		// 다른 작업 공간의 초안은 그곳을 떠날 때 이미 물었다.
		get drafting() { return [...drafts.values()].some((draft) => draft.workspace === workspace && (draft.saving || !!draft.text.trim())); },
		refresh: async () => client?.refresh()
	});

	$effect(() => {
		const session = createRequestClient({
			workspace, openEvents, base: resolve('/api/requests').slice(0, -'/api/requests'.length),
			publish: (value) => snapshot = value
		});
		client = session;
		untrack(() => session.start());
		return () => session.dispose();
	});
</script>

{#snippet requests(target: ReferenceTargetJson, writable: boolean | null, picture: RequestPicture | undefined)}
	{@const reference = formatReference(target)}
	{#if client && snapshot && reference && snapshot.workspace === workspace}
		{@const draftKey = JSON.stringify([workspace, reference])}
		{#key draftKey}
			<ReferenceRequest {target} {reference} {client} {snapshot} {writable} {drafts}
				{draftKey} {picture} linked={params.get('request')} mark={Number(params.get('mark'))} related={params.get('related') === '1'} />
		{/key}
	{/if}
{/snippet}

{#snippet add(sets: readonly ReferenceSet[] | null, current: string | undefined)}
	{#key workspace}<NewReference {workspace} {client} {snapshot} {sets} {current} {keepDrafts} />{/key}
{/snippet}

{@render children(requests, add)}
