<!-- 작업 공간을 바꿀 때만 원본·입력·구독을 새로 만든다. -->
<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import AssetScreen from './AssetScreen.svelte';

	let props: ComponentProps<typeof AssetScreen> = $props();
</script>

{#key props.api}
	<AssetScreen {...props} />
{/key}
