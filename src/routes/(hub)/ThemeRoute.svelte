<script lang="ts">
	import { refreshAll } from '$app/navigation';
	import { createDetailView, currentGeneration, type DetailGo } from '../../slices/hub-shell/index.ts';
	import { ThemePage } from '../../slices/themes/index.ts';
	import { SourceStrip, readCatalog, createEditor, keepDrafts, openEvents } from '../../slices/references/index.ts';
	import { group, statement } from '../../slices/taste/index.ts';
	import { formatReference, ReferenceRequests } from '../../slices/requests/index.ts';
	import { createPictureQueue } from '../../slices/scene-catalog/index.ts';

	let { eventsUrl, go, workspace }: { workspace: string | null; eventsUrl: string; go: DetailGo } = $props();
	const summary = currentGeneration();
	const view = createDetailView((search, options) => go(search, options), ['large']);
	const watchPicture = createPictureQueue((image) => Number(image.dataset.priority ?? 0));
</script>

<ThemePage Requests={ReferenceRequests} {workspace} {eventsUrl} move={view.move} query={view.search} generation={summary.current} pending={summary.pending}
	refresh={refreshAll} format={formatReference} openEditor={createEditor} {keepDrafts} {openEvents} {watchPicture} Sources={SourceStrip}
	readDirectory={(raw) => readCatalog(raw, { group, statement, format: formatReference })} />
