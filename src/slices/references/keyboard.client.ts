/** 대화창은 닫힌 뒤에도 애니메이션 동안 DOM에 남는다. 닫힌 층은 그 다음 키를 가로막지 않는다. */
export function panelEscape(event: KeyboardEvent) {
	return event.key === 'Escape' && !event.isComposing && !event.defaultPrevented &&
		!document.querySelector(':is([role="dialog"], [role="alertdialog"], [role="menu"]):not([data-state="closed"])') &&
		event.target instanceof Element && !!event.target.closest('[data-library]') &&
		!event.target.closest('input, textarea, select, [contenteditable]');
}
