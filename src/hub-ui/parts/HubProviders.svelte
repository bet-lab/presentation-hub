<!--
	허브 화면 공통 공급자(허브 화면 계획 4.3절). 허브 화면의 레이아웃이 한 번 싣는다.
	ModeWatcher 는 기본값 그대로다. 시스템 설정을 따르고, 사용자가 고른 모드를 기억하며, 모드를 바꾸는 순간에는 움직임을 끈다.
	Toaster 는 알림 한 곳이다. 알림을 띄우는 쪽은 svelte-sonner 의 toast() 를 부른다.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { ModeWatcher } from 'mode-watcher';
	import { Toaster } from '$hub-ui/ui/sonner/index.ts';

	let { children }: { children: Snippet } = $props();
</script>

<ModeWatcher />
<Toaster />
{@render children()}
