<!--
	아래 묶음의 레이아웃이 서지 못했을 때의 허브 틀. 그 레이아웃이 줄 세대가 없으므로 틀이 라이브의 세대를 스스로 받는다.
	있는 실험을 잠시 열지 못한 것이면 그 실험의 틀로 두어, 메뉴와 링크가 라이브를 가리키지 않게 한다. 그 실험의 세대는 받지 못한 것으로 둔다.
-->
<script lang="ts">
	import { page } from '$app/state';
	import HubShell from './HubShell.svelte';
	import LostScreen from './LostScreen.svelte';
	import type { LayoutGeneration } from './shell-generation.wire.ts';

	const name = $derived(page.status === 404 ? undefined : page.params.name);
	const workspace = $derived(name === undefined ? null : { name });
	const generation = $derived<LayoutGeneration>(workspace === null ? { id: null, starting: true } : { id: null, pending: Promise.resolve(null) });
</script>

<HubShell settings={page.data.settings} {generation} {workspace}>
	<LostScreen />
</HubShell>
