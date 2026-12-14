<!-- 시험용 페이지는 허브 스택(hub.css, 공통 공급자)으로 그린다. 뿌리 레이아웃은 /scenes/ 가 그대로이도록 허브 스택을 싣지 않는다 -->
<script lang="ts">
	import '$hub-ui/styles/hub.css';
	import HubProviders from '$hub-ui/parts/HubProviders.svelte';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();
</script>

<HubProviders>
	{@render children()}
</HubProviders>
