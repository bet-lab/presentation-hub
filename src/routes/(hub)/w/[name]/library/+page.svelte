<!-- 같은 작업 공간의 목록, 알림과 세대를 함께 연다. -->
<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { createDetailView, currentGeneration } from '../../../../../slices/hub-shell/index.ts';
	import { Library } from '../../../../../slices/references/index.ts';
	import { ReferenceSet, StatementRow, group, statement } from '../../../../../slices/taste/index.ts';
	import { formatReference, ReferenceRequests } from '../../../../../slices/requests/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const summary = currentGeneration();
	const view = createDetailView((search, options) =>
		goto(resolve(`/(hub)/w/[name]/library${search}`, { name: data.workspace.name }), options), ['item']);
</script>

<svelte:head>
	<title>참고 · {data.workspace.name} · 발표 허브</title>
</svelte:head>

<Library Requests={ReferenceRequests} workspace={data.workspace.name} api={resolve('/api/w/[name]/library', { name: data.workspace.name })} eventsUrl={resolve('/w/[name]/events', { name: data.workspace.name })}
	generation={summary.current} pending={summary.pending} query={view.search} refresh={invalidateAll}
	readers={{ group, statement, format: formatReference }} GroupView={ReferenceSet} Row={StatementRow}
	move={view.move} />
