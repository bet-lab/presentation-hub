<script lang="ts">
	import { replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { currentGeneration, currentViewSearch } from '../../../../slices/hub-shell/index.ts';
	import { keepDrafts } from '../../../../slices/references/index.ts';
	import { RequestList } from '../../../../slices/requests/index.ts';

	const summary = currentGeneration();
</script>

<svelte:head>
	<title>요청 · 발표 허브</title>
</svelte:head>

<RequestList {keepDrafts} workspace={null} generation={summary.current} query={currentViewSearch()}
	move={(search) => replaceState(resolve(`/(hub)/(live)/requests${search}`), {})} />
