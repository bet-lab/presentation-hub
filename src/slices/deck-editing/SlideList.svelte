<!-- 작업 공간이 바뀌면 앞 공간의 목록과 고른 것, 알림 구독을 버리고 화면을 새로 그린다. -->
<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import SlideScreen from './SlideScreen.svelte';

	let props: ComponentProps<typeof SlideScreen> = $props();
</script>

{#key props.listUrl}<SlideScreen {...props} />{/key}
