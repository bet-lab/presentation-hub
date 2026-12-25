<!--
	도구 줄 맨 왼쪽의 검색 칸. 폭과 높이가 화면마다 같다(1024px 보다 좁으면 어느 화면이나 함께 줄어, 옆의 필터와 상태 글이 한 줄에 선다). 이름(label)은 화면 낭독기가 읽고, placeholder 는 무엇으로 찾는지 적는다.
	글을 어떻게 받을지는 화면이 정한다. value 를 묶거나, 한글 조합을 기다리는 화면은 oninput 과 oncompositionend 를 넘긴다.
	손가락 화면에서는 44px 로 커진다.
-->
<script lang="ts">
	import type { ComponentProps } from 'svelte';
	import SearchIcon from '@lucide/svelte/icons/search';
	import * as InputGroup from '$hub-ui/ui/input-group/index.ts';
	import { cn } from '$hub-ui/cn.ts';

	let { ref = $bindable(null), value = $bindable(''), label, class: className, ...rest }:
		Omit<ComponentProps<typeof InputGroup.Input>, 'type' | 'files' | 'aria-label'> & { label: string } = $props();
</script>

<InputGroup.Root class={cn('max-w-xs max-lg:max-w-60 max-sm:max-w-none [@media(hover:none)]:h-11', className)}>
	<InputGroup.Addon><SearchIcon /></InputGroup.Addon>
	<InputGroup.Input type="search" bind:ref bind:value aria-label={label} class="[@media(hover:none)]:-my-px [@media(hover:none)]:h-11" {...rest} />
</InputGroup.Root>
