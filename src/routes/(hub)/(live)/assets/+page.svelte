<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { createDetailView } from '../../../../slices/hub-shell/index.ts';
	import { Assets } from '../../../../slices/references/index.ts';
	import { ReferenceRequests } from '../../../../slices/requests/index.ts';

	const view = createDetailView((search, options) => goto(resolve(`/(hub)/(live)/assets${search}`), options), ['item', 'example', 'guide'], ['new', 'upload', 'from']);
</script>

<svelte:head><title>애셋 · 발표 허브</title></svelte:head>

<Assets Requests={ReferenceRequests} workspace={null} api={resolve('/api/library')} eventsUrl={resolve('/events')} search={view.search} move={view.move}
	library={resolve('/(hub)/(live)/library')} decks={resolve('/(hub)/(live)/decks')}
	themes={resolve('/(hub)/(live)/themes')} examples={resolve('/api/examples')} />
