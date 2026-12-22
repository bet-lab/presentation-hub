<!-- 같은 작업 공간의 목록, 알림과 세대를 함께 연다. -->
<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { currentGeneration, currentViewSearch } from '../../../../slices/hub-shell/index.ts';
	import { Library } from '../../../../slices/references/index.ts';
	import { ReferenceSet, StatementRow, group, statement } from '../../../../slices/taste/index.ts';
	import { formatReference, ReferenceRequests } from '../../../../slices/requests/index.ts';

	const summary = currentGeneration();
</script>

<svelte:head>
	<title>참고 · 발표 허브</title>
</svelte:head>

<ReferenceRequests workspace={null} query={currentViewSearch()}>
	{#snippet children(requests)}
		<Library {requests} api={resolve('/api/library')} eventsUrl={resolve('/events')}
			generation={summary.current} pending={summary.pending} query={currentViewSearch()} refresh={invalidateAll}
			readers={{ group, statement, format: formatReference }} GroupView={ReferenceSet} Row={StatementRow}
			move={(search) => goto(resolve(`/(hub)/(live)/library${search}`), { replace: true, reset: false, shallow: true })} />
	{/snippet}
</ReferenceRequests>
