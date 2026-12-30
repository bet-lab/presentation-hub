<!--
	허브 화면 공통 공급자(허브 화면 계획 4.3절). 허브 화면의 레이아웃이 한 번 싣는다.
	ModeWatcher 는 기본값 그대로다. 시스템 설정을 따르고, 사용자가 고른 모드를 기억하며, 모드를 바꾸는 순간에는 움직임을 끈다.
	Toaster 는 알림 한 곳이다(오른쪽 아래, 창이 열려 있으면 오른쪽 위). 실패는 parts/failure-toast.ts 의 showFailure 로, 결과는 parts/result-toast.ts 의 showResult 로 띄운다.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { ModeWatcher } from 'mode-watcher';
	import { Toaster } from '$hub-ui/ui/sonner/index.ts';

	let { children }: { children: Snippet } = $props();

	/**
	 * 대화 상자와 휴대폰의 사이드바는 바깥을 누르면 닫힌다. 그 위에 뜬 알림을 누른 것은 바깥을 누른 것이 아니므로 대화 상자에는 제 안을 누른 것으로 알린다.
	 * 막기만 하면, 앞서 가림막을 쓸어내렸을 때부터 click을 기다리던 대화 상자가 알림의 click에 닫힌다.
	 */
	function keepDialog(event: PointerEvent) {
		// 창이 겹쳐 있으면 나중에 연 창이 초점을 가두고 바깥 누름에 답한다. 다른 창에 알리면 그 창이 제 바깥을 누른 것으로 안다.
		// 문서에 놓인 차례는 연 차례와 다를 수 있다. 창에서 연 목록에 초점이 있으면 어느 창에도 초점이 없다.
		const dialogs = [...document.querySelectorAll('[data-dialog-content][data-state="open"]')];
		const dialog = dialogs.find((one) => one.contains(document.activeElement)) ?? dialogs.at(-1);
		if (!dialog) return;
		event.stopPropagation();
		dialog.dispatchEvent(new PointerEvent('pointerdown', event));
	}

	let toasts = $state<HTMLElement>();
	/**
	 * 맨 앞 알림의 높이를 문서에 적는다. 열린 창이 그만큼 비켜 선다(hub.css). 높이는 알림 목록의 style 에만 있어 창에는 닿지 않는다.
	 * 걷히는 알림은 높이가 먼저 0 이 된다. 그때부터 없는 것으로 본다
	 */
	$effect(() => {
		if (!toasts) return;
		const root = document.documentElement;
		const note = (height = 0) => {
			root.toggleAttribute('data-toast-room', height > 0);
			if (height > 0) root.style.setProperty('--front-toast', height + 'px');
			else root.style.removeProperty('--front-toast');
		};
		const watch = new MutationObserver(() => {
			note(parseFloat(toasts?.querySelector<HTMLElement>('[data-sonner-toaster]')?.style.getPropertyValue('--front-toast-height') || '0'));
		});
		watch.observe(toasts, { subtree: true, childList: true, attributeFilter: ['style'] });
		return () => { watch.disconnect(); note(); };
	});
</script>

<ModeWatcher />
<!-- 가려진 알림의 단추는 누를 수 없다. 여덟은 휴대폰 화면(390×844)에 펼쳐도 모두 들어가는 수다.
     대화 상자와 메뉴는 열린 동안 본문이 누름을 받지 않게 한다. 알림은 가려지지 않은 자리에서 누름을 받는다. 받지 않으면 뒤에 있는 단추가 눌린다.
     닫기 단추는 휴대폰에서 화면 왼쪽 끝에 가까워, 누르는 자리 44px 이 잘리지 않게 안쪽으로 4px 민다. -->
<div class="contents" bind:this={toasts}>
	<Toaster containerAriaLabel="알림" closeButtonAriaLabel="알림 닫기" visibleToasts={8} pauseWhenPageIsHidden onpointerdown={keepDialog}
		toastOptions={{ classes: { toast: 'cn-toast pointer-events-auto', actionButton: '[@media(hover:none)]:h-11!', cancelButton: '[@media(hover:none)]:h-11!', closeButton: 'touch-target [@media(hover:none)]:after:ml-1' } }} />
</div>
{@render children()}
