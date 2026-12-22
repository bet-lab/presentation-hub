<script lang="ts">
	import { resolve } from '$app/paths';
	import { Editor } from '../../../../../../../slices/deck-editing/index.ts';
	import { EditorEntry } from '../../../../../../../slices/hub-shell/index.ts';
	import { createPictureQueue } from '../../../../../../../slices/scene-catalog/index.ts';
	import type { PageProps } from './$types';

	let { data, params }: PageProps = $props();
	const watchPicture = createPictureQueue();
</script>

<svelte:head>
	<title>덱 편집 · {params.id} · {data.workspace.name} · 발표 허브</title>
</svelte:head>

<EditorEntry {Editor} id={params.id} workspace={data.workspace.name} screen={data.screen}
	eventsUrl={resolve('/w/[name]/events', { name: data.workspace.name })} {watchPicture} />
