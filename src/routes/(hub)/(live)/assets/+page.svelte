<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { currentViewSearch } from '../../../../slices/hub-shell/index.ts';
	import { Assets } from '../../../../slices/references/index.ts';
	import { ReferenceRequests } from '../../../../slices/requests/index.ts';
</script>

<svelte:head><title>애셋 · 발표 허브</title></svelte:head>

<ReferenceRequests workspace={null} query={currentViewSearch()}>
	{#snippet children(requests)}
		<Assets {requests} api={resolve('/api/library')} eventsUrl={resolve('/events')} search={currentViewSearch()}
			move={(search) => goto(resolve(`/(hub)/(live)/assets${search}`), { replace: true, reset: false, shallow: true })}
			library={resolve('/(hub)/(live)/library')} decks={resolve('/(hub)/(live)/decks')} />
	{/snippet}
</ReferenceRequests>
