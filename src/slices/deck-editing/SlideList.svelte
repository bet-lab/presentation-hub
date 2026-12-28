<!-- 작업 공간이 바뀌면 앞 공간의 목록과 고른 것, 알림 구독을 버리고 화면을 새로 그린다. -->
<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import SlideScreen from './SlideScreen.svelte';

	/** whole은 지금 모든 덱을 보이는 중인지 알려 준다. 이 화면 아래에 다른 구역을 두는 페이지가 받는다. */
	let { whole = $bindable(false), ...props }: ComponentProps<typeof SlideScreen> = $props();
</script>

{#key props.listUrl}<SlideScreen {...props} bind:whole />{/key}
