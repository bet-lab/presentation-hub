<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { openEvents } from '../../../../../../../slices/references/index.ts';
	import { TakeChooser, provideChooserAddress } from '../../../../../../../slices/deck-editing/index.ts';
	import { EditorEntry, createViewState } from '../../../../../../../slices/hub-shell/index.ts';
	import type { PageProps } from './$types';

	let { data, params }: PageProps = $props();
	provideChooserAddress(createViewState((search, options) =>
		goto(resolve(`/(hub)/w/[name]/decks/[id]/versions${search}`, { name: data.workspace.name, id: params.id }), options)));
</script>

<svelte:head>
	<title>버전 고르기 · {params.id} · {data.workspace.name} · 발표 허브</title>
</svelte:head>

<EditorEntry Editor={TakeChooser} id={params.id} workspace={data.workspace.name} screen={data.screen} unbuilt={data.unbuilt}
	eventsUrl={resolve('/w/[name]/events', { name: data.workspace.name })} {openEvents} />
