<!--
	허브 화면의 고르기 칸. 브라우저의 <select> 를 그대로 써서 키보드, 화면 낭독기, 휴대폰의 고르기 판이 그대로 동작하고, 모양만 입력 칸과
	맞춘다(높이, 바탕, 테두리, 초점, 펼침 표시). 폭과 자리는 class 로 준다. 손가락 화면에서는 44px 로 커진다.
	줄마다 그림이나 설명이 들어가는 목록은 ui/select 를 쓴다.
-->
<script lang="ts">
	import type { HTMLSelectAttributes } from 'svelte/elements';
	import ChevronDownIcon from '@lucide/svelte/icons/chevron-down';
	import { cn, type WithElementRef } from '$hub-ui/cn.ts';

	let {
		ref = $bindable(null),
		value = $bindable(),
		class: className,
		children,
		...rest
	}: WithElementRef<Omit<HTMLSelectAttributes, 'multiple' | 'size'>, HTMLSelectElement> = $props();
</script>

<span class={cn('relative inline-flex min-w-0 items-center', className)}>
	<select
		bind:this={ref}
		bind:value
		data-slot="native-select"
		class="h-control w-full min-w-0 cursor-pointer appearance-none truncate rounded-md border border-input pr-7 pl-2 text-xs font-normal text-foreground outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/30 aria-invalid:border-destructive aria-invalid:ring-2 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 disabled:cursor-not-allowed disabled:opacity-50 [@media(hover:none)]:h-11"
		{...rest}
	>
		{@render children?.()}
	</select>
	<ChevronDownIcon class="pointer-events-none absolute right-2 size-3.5 text-muted-foreground" aria-hidden="true" />
</span>
