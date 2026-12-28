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

	/**
	 * 대화 상자는 바깥을 누르면 닫힌다. 그 위에 뜬 알림을 누른 것은 바깥을 누른 것이 아니므로 대화 상자에는 제 안을 누른 것으로 알린다.
	 * 막기만 하면, 앞서 가림막을 쓸어내렸을 때부터 click을 기다리던 대화 상자가 알림의 click에 닫힌다.
	 */
	function keepDialog(event: PointerEvent) {
		// 창이 겹쳐 있으면 나중에 연 것이 문서의 뒤에 있고 맨 위에 보인다. 아래 창에 알리면 맨 위 창이 제 바깥을 누른 것으로 안다.
		const dialog = [...document.querySelectorAll('[data-slot="dialog-content"][data-state="open"]')].at(-1);
		if (!dialog) return;
		event.stopPropagation();
		dialog.dispatchEvent(new PointerEvent('pointerdown', event));
	}
</script>

<ModeWatcher />
<!-- 가려진 알림의 단추는 누를 수 없다. 여덟은 휴대폰 화면(390×844)에 펼쳐도 모두 들어가는 수다.
     대화 상자와 메뉴는 열린 동안 본문이 누름을 받지 않게 한다. 알림은 그 위에 보이므로 누름을 받는다. 받지 않으면 뒤에 있는 단추가 눌린다. -->
<Toaster containerAriaLabel="알림" closeButtonAriaLabel="알림 닫기" visibleToasts={8} pauseWhenPageIsHidden onpointerdown={keepDialog}
	toastOptions={{ classes: { toast: 'cn-toast pointer-events-auto', actionButton: '[@media(hover:none)]:h-11!', cancelButton: '[@media(hover:none)]:h-11!' } }} />
{@render children()}
