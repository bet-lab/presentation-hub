<!-- 실험이 바꾼 구간을 지금과 나란히 보고, 합치거나 고칠 점을 모아 돌려보내는 화면. 실험이 바뀌면 처음부터 새로 읽는다 -->
<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import ReviewScreen from './ReviewScreen.svelte';

	let { name, ...input }: ComponentProps<typeof ReviewScreen> = $props();
</script>

{#key name}<ReviewScreen {name} {...input} />{/key}
