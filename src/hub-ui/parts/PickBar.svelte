<!--
	고른 것에 할 일을 놓는 줄. 하나라도 고른 동안 화면 아래에 붙는다. 알림이 이 줄의 단추를 가리지 않게 알림을 줄 위로 올린다.
	왼쪽에 고른 수와 고르기를 넓히고 푸는 단추를, children 에 고른 것에 할 일을 둔다.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';

	let { label, count, unit, all, clear, children }: {
		/** 줄의 이름 */
		label: string;
		count: number;
		/** 세는 말. 「장」이면 「3장 고름」이다 */
		unit: string;
		/** 아직 고르지 않은 것이 남았을 때만 준다 */
		all?: () => void;
		clear(): void;
		children: Snippet;
	} = $props();
</script>

<div role="region" aria-label={label} data-pick-bar
	class="sticky bottom-0 z-5 flex min-h-bar flex-wrap items-center gap-2 border-t bg-background px-page py-1.5 [@media(hover:none)]:[&_[data-slot=button]]:min-h-11 [@media(hover:none)]:[&_[data-slot=button]]:min-w-11">
	<span class="font-medium tabular-nums" role="status">{count}{unit} 고름</span>
	{#if all}<Button variant="ghost" size="sm" onclick={all}>모두 고르기</Button>{/if}
	<Button variant="ghost" size="sm" onclick={clear}>모두 해제</Button>
	<div class="ml-auto flex flex-wrap items-center gap-2">{@render children()}</div>
</div>

<style>
	:global(body:has([data-pick-bar]) [data-sonner-toaster][data-y-position='bottom']) { margin-bottom: calc(var(--spacing) * 11); }
</style>
