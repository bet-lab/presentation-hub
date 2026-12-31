<script lang="ts">
	import { afterNavigate, invalidate, replaceState } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { createDeckPreview, editorNames, openDeckText } from '../../../../../slices/deck-editing/index.ts';
	import { ChangesPage, reviewPreview } from '../../../../../slices/deck-review/index.ts';
	import { ChangedFiles, markName, marksInText, nextMarkNumber, PicturePicker, pointLabel } from '../../../../../slices/requests/index.ts';
	import { currentReviewPath, currentViewSearch } from '../../../../../slices/hub-shell/index.ts';
	import { openEvents } from '../../../../../slices/references/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const pointing = {
		Picker: PicturePicker, markName, marksInText, nextMarkNumber, pointLabel,
		preview: reviewPreview((which) => data.generations[which], openDeckText, createDeckPreview)
	};
</script>

<svelte:head>
	<title>바뀐 슬라이드 · {data.workspace.name} · 발표 허브</title>
</svelte:head>

<ChangesPage register={currentReviewPath()} {ChangedFiles} {pointing} name={data.workspace.name}
	metas={[data.generations.next?.sceneMetas, data.generations.now?.sceneMetas]} names={editorNames} query={currentViewSearch()} {openEvents} reload={() => invalidate('hub:review-stage', true)} {afterNavigate}
	move={(search) => replaceState(resolve(`/(hub)/w/[name]/changes${search}`, { name: data.workspace.name }), {})} />
