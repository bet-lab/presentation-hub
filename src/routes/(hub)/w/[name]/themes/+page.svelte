<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import ThemeRoute from '../../../ThemeRoute.svelte';
	import type { PageProps } from './$types';
	let { data }: PageProps = $props();
</script>

<svelte:head>
	<title>테마 · {data.workspace.name} · 발표 허브</title>
</svelte:head>

<ThemeRoute workspace={data.workspace.name} eventsUrl={resolve('/w/[name]/events', { name: data.workspace.name })}
	move={(search) => goto(resolve(`/(hub)/w/[name]/themes${search}`, { name: data.workspace.name }), { replace: true, reset: false, shallow: true })} />
