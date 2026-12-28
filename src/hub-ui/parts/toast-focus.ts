/**
 * 알림의 단추에 남은 초점을 뗀다. 남으면 바로 누른 ⌘Z가 편집기에 오지 않는다. 대화 상자를 연 채 눌렀으면 초점은
 * 이미 대화 상자로 돌아가 있으므로 그대로 둔다
 */
export function leaveToast(): void {
	const at = document.activeElement;
	if (at instanceof HTMLElement && at.closest('[data-sonner-toaster]')) at.blur();
}
