<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { currentViewSearch } from '../../../../slices/hub-shell/index.ts';
	import { Assets } from '../../../../slices/references/index.ts';
</script>

<svelte:head><title>애셋 · 발표 허브</title></svelte:head>

<Assets api={resolve('/api/library')} eventsUrl={resolve('/events')} search={currentViewSearch()}
	move={(search) => goto(resolve(`/(hub)/(live)/assets${search}`), { replace: true, reset: false, shallow: true })}
	library={resolve('/(hub)/(live)/library')} decks={resolve('/(hub)/(live)/decks')} />
