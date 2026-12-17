<!--
	알림 주소가 바뀔 수 있는 장면 화면. 같은 페이지가 다른 알림 주소(다른 작업 공간)로 다시 쓰이면, 앞 작업 공간에서 받은 빌드 알림과
	그 구독을 버리고 장면 화면을 새로 그린다. 새 작업 공간의 첫 알림이 오기 전에 앞 작업 공간의 빌드 거절이 새 화면에 남지 않는다.
-->
<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import SceneList from './SceneList.svelte';

	let props: ComponentProps<typeof SceneList> = $props();
</script>

{#key props.eventsUrl}
	<SceneList {...props} />
{/key}
