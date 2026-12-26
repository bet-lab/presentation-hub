<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { createDetailView, currentGeneration } from '../../../../slices/hub-shell/index.ts';
	import { keepDrafts } from '../../../../slices/references/index.ts';
	import { RequestList } from '../../../../slices/requests/index.ts';

	const summary = currentGeneration();
	// 번호가 없는 요청은 파일로 연다.
	const view = createDetailView((search, options) => goto(resolve(`/(hub)/(live)/requests${search}`), options), ['request', 'file']);
</script>

<svelte:head>
	<title>요청 · 발표 허브</title>
</svelte:head>

<RequestList {keepDrafts} workspace={null} generation={summary.current} query={view.search} move={view.move} />
