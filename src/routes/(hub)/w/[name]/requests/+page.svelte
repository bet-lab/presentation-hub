<script lang="ts">
	import { replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { currentViewSearch } from '../../../../../slices/hub-shell/index.ts';
	import { keepDrafts } from '../../../../../slices/references/index.ts';
	import { RequestList } from '../../../../../slices/requests/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>요청 · {data.workspace.name} · 발표 허브</title>
</svelte:head>

<RequestList {keepDrafts} workspace={data.workspace.name} query={currentViewSearch()}
	move={(search) => replaceState(resolve(`/(hub)/w/[name]/requests${search}`, { name: data.workspace.name }), {})} />
