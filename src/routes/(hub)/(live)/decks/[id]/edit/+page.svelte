<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { PinComposer } from '../../../../../../slices/requests/index.ts';
	import { keepDrafts, openEvents } from '../../../../../../slices/references/index.ts';
	import { Editor, provideEditorPins } from '../../../../../../slices/deck-editing/index.ts';
	import { EditorEntry, createViewState } from '../../../../../../slices/hub-shell/index.ts';
	import { createPictureQueue } from '../../../../../../slices/scene-catalog/index.ts';
	import type { PageProps } from './$types';

	let { data, params }: PageProps = $props();
	const watchPicture = createPictureQueue();
	const address = createViewState((search, options) =>
		goto(resolve(`/(hub)/(live)/decks/[id]/edit${search}`, { id: params.id }), options));
	provideEditorPins({ Composer: PinComposer, address, keepDrafts, openEvents });
</script>

<svelte:head>
	<title>덱 편집 · {params.id} · 발표 허브</title>
</svelte:head>

<EditorEntry {Editor} id={params.id} screen={data.screen} eventsUrl={resolve('/events')} {openEvents} {watchPicture} />
