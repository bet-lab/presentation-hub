<!--
	머리줄. 사이드바 접기, 페이지 제목, 그 페이지의 상태와 동작, 작업 공간 메뉴를 한 줄에 둔다.
	제목은 한 줄이고 자리가 모자라면 말줄임으로 자른다.
-->
<script lang="ts">
	import PanelLeftIcon from '@lucide/svelte/icons/panel-left';
	import type { Snippet } from 'svelte';
	import { Button } from '$hub-ui/ui/button/index.ts';
	import { Separator } from '$hub-ui/ui/separator/index.ts';
	import * as Sidebar from '$hub-ui/ui/sidebar/index.ts';
	import WorkspaceMenu from './WorkspaceMenu.svelte';

	let {
		title,
		status,
		actions
	}: {
		title: string;
		/** 제목 옆의 상태(편집기의 저장 상태) */
		status?: Snippet;
		/** 이 페이지의 동작 */
		actions?: Snippet;
	} = $props();

	const sidebar = Sidebar.useSidebar();
</script>

<!-- 접기 단추의 아이콘과 오른쪽 끝의 단추가 본문의 좌우 여백(px-page)과 같은 세로줄에 선다 -->
<header class="sticky top-0 z-10 flex h-bar shrink-0 items-center gap-2 border-b bg-background pr-page pl-2.5">
	<Button variant="ghost" size="icon-sm" aria-label="사이드바 접기" class="text-muted-foreground" onclick={() => sidebar.toggle()}>
		<PanelLeftIcon />
	</Button>
	<Separator orientation="vertical" class="my-auto h-4 self-auto!" />
	<h1 class="min-w-0 truncate pl-1 text-base font-semibold" {title}>{title}</h1>
	{@render status?.()}
	<div class="ml-auto flex shrink-0 items-center gap-2 pl-2">
		{@render actions?.()}
		<WorkspaceMenu />
	</div>
</header>
