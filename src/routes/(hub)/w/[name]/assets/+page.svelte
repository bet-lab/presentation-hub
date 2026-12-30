<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { createDetailView } from '../../../../../slices/hub-shell/index.ts';
	import { Assets } from '../../../../../slices/references/index.ts';
	import { ReferenceRequests } from '../../../../../slices/requests/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const params = $derived({ name: data.workspace.name });
	const view = createDetailView((search, options) => goto(resolve(`/(hub)/w/[name]/assets${search}`, params), options), ['item', 'example', 'guide'], ['new', 'upload', 'from']);
</script>

<svelte:head><title>애셋 · {params.name} · 발표 허브</title></svelte:head>

<Assets Requests={ReferenceRequests} workspace={data.workspace.name} api={resolve('/api/w/[name]/library', params)} eventsUrl={resolve('/w/[name]/events', params)} search={view.search} move={view.move}
	library={resolve('/(hub)/w/[name]/library', params)}
	decks={resolve('/(hub)/w/[name]/decks', params)}
	themes={resolve('/(hub)/w/[name]/themes', params)} examples={resolve('/api/examples')} />
