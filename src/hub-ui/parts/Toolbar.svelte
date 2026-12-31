<!--
	화면의 도구 줄. 본문의 맨 위, 머리줄 바로 아래에 붙어 긴 목록을 내려도 보인다(머리줄보다 아래 층, 바탕을 깔아 목록이 비치지 않는다).
	본문을 감싼 여백 밖에 둔다. 좌우 여백과 높이를 이 줄이 정하므로 메뉴를 옮겨도 검색 칸이 같은 자리에 선다.
	검색 칸(SearchField)을 먼저 둔다. 목록 이동이 있으면 views를 켜고 필터는 filters에 둔다. 그 뒤에, end 에 개수, 보기 방식, 주 단추의 차례로 둔다. 불러오는 동안에도 같은 조작부를 그려 둔다.
	뒤늦게 뜨는 글은 status 로 준다. 남는 자리에만 그려 이웃을 밀지 않는다. 좁은 화면에서 줄을 바꾸는 조작부에서는 글이 잘리는 대신 다음 줄로 내려간다.
	손가락 화면에서 단추를 44px 로 키우는 일은 이 줄이 한다.
	조작부가 많은 화면은 wrap 으로 줄을 바꾼다. 좁은 화면에서는 여러 줄이 목록을 가리므로 붙지 않는다.
	아래에 붙는 것이 있으면 height 를 묶어 그만큼 내려 붙인다.
-->
<script lang="ts">
	import ToolbarViews from './ToolbarViews.svelte';
	import type { Snippet } from 'svelte';
	import type { HTMLAttributes } from 'svelte/elements';
	import { cn } from '$hub-ui/cn.ts';

	let { element = $bindable(null), height = $bindable(0), views = false, wrap = false, status = '', class: className, children, filters, end, endClass, ...rest }:
		HTMLAttributes<HTMLDivElement> & {
			element?: HTMLElement | null;
			/** 줄의 높이(px) */
			height?: number;
			views?: boolean;
			wrap?: boolean;
			status?: string;
			filters?: Snippet;
			end?: Snippet;
			/** 오른쪽 조작부의 묶음 배치에 쓰는 클래스다. */
			endClass?: string;
		} = $props();
</script>

<div bind:this={element} bind:offsetHeight={height} data-slot="toolbar" {...rest}
	class={cn('sticky top-bar z-5 flex min-h-bar shrink-0 items-center gap-x-3 gap-y-1.5 border-b bg-background px-page py-1.25',
		'[@media(hover:none)]:[&_:is(button,[data-slot=button])]:min-h-11',
		views && '@container flex-wrap', wrap && 'flex-wrap max-md:static max-md:py-2', className)}>
	{@render children?.()}
	{#if views}<ToolbarViews />{/if}
	{@render filters?.()}
	<p role="status" class={cn('min-w-0 flex-1 truncate text-right text-muted-foreground empty:sr-only', wrap && 'max-md:basis-auto')} title={status || undefined}>{status}</p>
	{#if end}<div class={cn('ml-auto flex min-w-0 shrink-0 items-center gap-x-3', endClass)}>{@render end()}</div>{/if}
</div>
