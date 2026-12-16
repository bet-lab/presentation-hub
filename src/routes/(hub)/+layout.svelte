<!-- 허브 화면의 레이아웃. 허브 스택(hub.css, 공통 공급자)과 허브 틀을 싣고, 페이지는 틀의 본문 자리에 그린다 -->
<script lang="ts">
	import '$hub-ui/styles/hub.css';
	import HubProviders from '$hub-ui/parts/HubProviders.svelte';
	import { HubShell } from '../../slices/hub-shell/index.ts';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();
</script>

<HubProviders>
	<HubShell settings={data.settings} generation={data.generation}>
		{@render children()}
	</HubShell>
</HubProviders>
