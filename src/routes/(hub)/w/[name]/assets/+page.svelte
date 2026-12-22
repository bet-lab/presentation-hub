<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { currentViewSearch } from '../../../../../slices/hub-shell/index.ts';
	import { Assets } from '../../../../../slices/references/index.ts';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();
	const params = $derived({ name: data.workspace.name });
</script>

<svelte:head><title>애셋 · {params.name} · 발표 허브</title></svelte:head>

{#key params.name}
	<Assets api={resolve('/api/w/[name]/library', params)} eventsUrl={resolve('/w/[name]/events', params)} search={currentViewSearch()}
		move={(search) => goto(resolve(`/(hub)/w/[name]/assets${search}`, params), { replace: true, reset: false, shallow: true })}
		library={resolve('/(hub)/w/[name]/library', params)}
		decks={resolve('/(hub)/w/[name]/decks', params)} />
{/key}
