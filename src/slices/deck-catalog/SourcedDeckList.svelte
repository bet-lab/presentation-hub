<!--
	목록 주소가 바뀔 수 있는 덱 목록 화면. 같은 페이지가 다른 목록 주소(다른 작업 공간)로 다시 쓰이면, 앞 목록과 그 실패 알림, 알림
	구독을 버리고 덱 목록 화면을 새로 그린다. 새 목록을 받기 전에 앞 목록의 덱이 새 주소의 발표·그림 주소로 남지 않는다.
-->
<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import DeckList from './DeckList.svelte';

	let props: Omit<ComponentProps<typeof DeckList>, 'source'> = $props();
</script>

{#key props.listUrl}
	<DeckList {...props} source="workspace" />
{/key}
