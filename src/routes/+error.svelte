<!-- 어느 화면에도 없는 주소. 허브의 틀 안에서 무엇이 없는지와 갈 곳을 보인다 -->
<script lang="ts">
	import '$hub-ui/styles/hub.css';
	import HubProviders from '$hub-ui/parts/HubProviders.svelte';
	import { LostShell } from '../slices/hub-shell/index.ts';
</script>

<HubProviders>
	<LostShell />
</HubProviders>
