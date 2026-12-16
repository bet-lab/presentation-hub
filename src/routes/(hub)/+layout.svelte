<!-- 허브 화면의 레이아웃. 허브 스택(hub.css, 공통 공급자)과 허브 틀을 싣는다. 발표 화면과 장면 화면은 이 묶음 밖이다 -->
<script lang="ts">
	import '$hub-ui/styles/hub.css';
	import HubProviders from '$hub-ui/parts/HubProviders.svelte';
	import type { LayoutProps } from './$types';
	import HubShell from './screens/HubShell.svelte';

	let { data, children }: LayoutProps = $props();

	// 허브 화면의 글은 한국어다. 문서의 언어를 맞춰 줄바꿈과 화면 읽기가 한국어 규칙을 따르게 한다
	$effect(() => {
		document.documentElement.lang = 'ko';
	});
</script>

<HubProviders>
	<HubShell decks={data.decks.decks} sidebarOpen={data.sidebarOpen}>
		{@render children()}
	</HubShell>
</HubProviders>
