<script lang="ts">
	import { invalidateAll } from '$app/navigation';
	import { currentGeneration, currentViewSearch } from '../../slices/hub-shell/index.ts';
	import { ThemePage } from '../../slices/themes/index.ts';
	import { SourceStrip, readCatalog, createEditor, keepDrafts, openEvents } from '../../slices/references/index.ts';
	import { group, statement } from '../../slices/taste/index.ts';
	import { formatReference, ReferenceRequests } from '../../slices/requests/index.ts';
	import { createPictureQueue } from '../../slices/scene-catalog/index.ts';

	let { eventsUrl, move, workspace }: { workspace: string | null; eventsUrl: string; move: (search: `?${string}`) => Promise<void> } = $props();
	const summary = currentGeneration();
	const watchPicture = createPictureQueue();
</script>

<ThemePage Requests={ReferenceRequests} {workspace} {eventsUrl} {move} query={currentViewSearch()} generation={summary.current} pending={summary.pending}
	refresh={invalidateAll} format={formatReference} openEditor={createEditor} {keepDrafts} {openEvents} {watchPicture} Sources={SourceStrip}
	readDirectory={(raw) => readCatalog(raw, { group, statement, format: formatReference })} />
