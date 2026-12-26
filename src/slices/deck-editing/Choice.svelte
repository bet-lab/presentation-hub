<!--
	이어 붙은 칸에서 하나를 고르는 자리(ToggleGroup)의 칸. 고른 칸은 글자와 테두리를 선택 색으로 그린다.
	테두리는 이웃과 나눠 쓰는 1px 선 위에 겹쳐 그리므로 골라도 칸의 폭이 달라지지 않는다.
-->
<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import { cn } from '$hub-ui/cn.ts';
	import * as ToggleGroup from '$hub-ui/ui/toggle-group/index.ts';

	let { class: extra, ...rest }: ComponentProps<typeof ToggleGroup.Item> = $props();
</script>

<ToggleGroup.Item {...rest} class={cn(
	'relative h-8 flex-1 [@media(hover:none)]:h-11 aria-checked:font-semibold',
	'aria-checked:text-selected aria-checked:hover:text-selected aria-checked:after:pointer-events-none aria-checked:after:absolute',
	'aria-checked:after:-inset-px aria-checked:after:rounded-[inherit] aria-checked:after:border aria-checked:after:border-selected',
	extra
)} />
