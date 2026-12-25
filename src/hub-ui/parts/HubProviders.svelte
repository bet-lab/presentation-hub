<!--
	허브 화면 공통 공급자(허브 화면 계획 4.3절). 허브 화면의 레이아웃이 한 번 싣는다.
	ModeWatcher 는 기본값 그대로다. 시스템 설정을 따르고, 사용자가 고른 모드를 기억하며, 모드를 바꾸는 순간에는 움직임을 끈다.
	Toaster 는 알림 한 곳이다(오른쪽 아래). 실패는 parts/failure-toast.ts 의 showFailure 로, 결과는 parts/result-toast.ts 의 showResult 로 띄운다.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { ModeWatcher } from 'mode-watcher';
	import { Toaster } from '$hub-ui/ui/sonner/index.ts';

	let { children }: { children: Snippet } = $props();
</script>

<ModeWatcher />
<!-- 가려진 알림의 단추는 누를 수 없다. 여덟은 휴대폰 화면(390×844)에 펼쳐도 모두 들어가는 수다 -->
<Toaster containerAriaLabel="알림" closeButtonAriaLabel="알림 닫기" visibleToasts={8} pauseWhenPageIsHidden
	toastOptions={{ classes: { toast: 'cn-toast', actionButton: '[@media(hover:none)]:h-11!', cancelButton: '[@media(hover:none)]:h-11!' } }} />
{@render children()}
