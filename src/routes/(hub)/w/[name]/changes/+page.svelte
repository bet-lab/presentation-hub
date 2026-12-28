<script lang="ts">
	import { afterNavigate, invalidateAll, replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { editorNames } from '../../../../../slices/deck-editing/index.ts';
	import { ChangesPage } from '../../../../../slices/deck-review/index.ts';
	import { ChangedFiles } from '../../../../../slices/requests/index.ts';
	import { currentReviewPath, currentViewSearch } from '../../../../../slices/hub-shell/index.ts';
	import { openEvents } from '../../../../../slices/references/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>바뀐 슬라이드 · {data.workspace.name} · 발표 허브</title>
</svelte:head>

<ChangesPage register={currentReviewPath()} {ChangedFiles} name={data.workspace.name} metas={data.metas} names={editorNames} query={currentViewSearch()} {openEvents} reload={invalidateAll} {afterNavigate}
	move={(search) => replaceState(resolve(`/(hub)/w/[name]/changes${search}`, { name: data.workspace.name }), {})} />
