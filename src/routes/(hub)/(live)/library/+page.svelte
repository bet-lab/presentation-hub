<!-- 같은 작업 공간의 목록, 알림과 세대를 함께 연다. -->
<script lang="ts">
	import { goto, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { currentViewSearch } from '../../../../slices/hub-shell/index.ts';
	import { Library } from '../../../../slices/references/index.ts';
	import { ReferenceSet, StatementRow, group, statement } from '../../../../slices/taste/index.ts';
	import { formatReference } from '../../../../slices/requests/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>참고 · 발표 허브</title>
</svelte:head>

<Library api={resolve('/api/library')} eventsUrl={resolve('/events')}
	generation={data.generation} query={currentViewSearch()} refresh={invalidateAll}
	readers={{ group, statement, format: formatReference }} GroupView={ReferenceSet} Row={StatementRow}
	move={(search) => goto(resolve(`/(hub)/(live)/library${search}`), { replace: true, reset: false, shallow: true })} />
