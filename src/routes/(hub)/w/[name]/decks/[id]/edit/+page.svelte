<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { EditorExport, forgetCreation } from '../../../../../../../slices/deck-catalog/index.ts';
	import { PinComposer } from '../../../../../../../slices/requests/index.ts';
	import { keepDrafts, openEvents } from '../../../../../../../slices/references/index.ts';
	import { presentationKeys } from '../../../../../../../slices/presenter-view/index.ts';
	import { Editor, providePresentKeys, provideEditorExport, provideEditorMedia, provideEditorPins, provideThemeLanguages } from '../../../../../../../slices/deck-editing/index.ts';
	import { acceptedTypes, mediaTypeOf } from '../../../../../../../slices/media/index.ts';
	import { EditorEntry, createViewState } from '../../../../../../../slices/hub-shell/index.ts';
	import { specimenScenes, themeLanguages } from '../../../../../../../slices/themes/index.ts';
	import type { PageProps } from './$types';

	let { data, params }: PageProps = $props();
	const address = createViewState((search, options) =>
		goto(resolve(`/(hub)/w/[name]/decks/[id]/edit${search}`, { name: data.workspace.name, id: params.id }), options));
	$effect(() => forgetCreation(params.id, data.workspace.name));
	provideEditorExport(EditorExport);
	provideEditorMedia({ types: acceptedTypes, typeOf: mediaTypeOf });
	provideEditorPins({ Composer: PinComposer, address, keepDrafts, openEvents });
	provideThemeLanguages(themeLanguages);
	providePresentKeys(presentationKeys);
</script>

<svelte:head>
	<title>덱 편집 · {params.id} · {data.workspace.name} · 발표 허브</title>
</svelte:head>

<EditorEntry {Editor} {specimenScenes} id={params.id} workspace={data.workspace.name} screen={data.screen} unbuilt={data.unbuilt} missing={data.missing}
	eventsUrl={resolve('/w/[name]/events', { name: data.workspace.name })} {openEvents} />
