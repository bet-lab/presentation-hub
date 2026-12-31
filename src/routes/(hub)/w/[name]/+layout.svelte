<!-- 작업 공간 화면의 레이아웃. 허브 틀을 그 작업 공간의 세대와 이름으로 싣고, 페이지는 틀의 본문 자리에 그린다 -->
<script lang="ts">
	import { HubShell } from '../../../../slices/hub-shell/index.ts';
	import { openEvents } from '../../../../slices/references/index.ts';
	import { watchReplies } from '../../../../slices/requests/index.ts';
	import { resolve } from '$app/paths';
	import type { LayoutProps } from './$types';

	let { data, children }: LayoutProps = $props();

	const replies = watchReplies(() => data.workspace.name, resolve('/'));
</script>

<HubShell {openEvents} settings={data.settings} generation={data.generation} workspace={data.workspace} unread={replies.count}>
	{@render children()}
</HubShell>
