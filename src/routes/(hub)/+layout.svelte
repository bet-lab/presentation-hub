<!-- 허브 화면의 레이아웃. 허브 스택(hub.css, 공통 공급자)을 싣는다. 허브 틀은 아래 묶음의 레이아웃이 제 세대로 그린다 -->
<script lang="ts">
	import '$hub-ui/styles/hub.css';
	import HubProviders from '$hub-ui/parts/HubProviders.svelte';
	import { provideRecentRun } from '../../slices/deck-catalog/index.ts';
	import { recentRun } from '../../slices/stage-build/index.ts';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
	provideRecentRun(recentRun);
</script>

<HubProviders>
	{@render children()}
</HubProviders>
