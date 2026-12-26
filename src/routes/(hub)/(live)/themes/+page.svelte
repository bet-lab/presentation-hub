<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import ThemeRoute from '../../ThemeRoute.svelte';
</script>

<svelte:head>
	<title>테마 · 발표 허브</title>
</svelte:head>

<ThemeRoute workspace={null} eventsUrl={resolve('/events')}
	go={(search, options) => goto(resolve(`/(hub)/(live)/themes${search}`), options)} />
