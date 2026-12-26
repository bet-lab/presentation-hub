/** 대화창은 닫힌 뒤에도 애니메이션 동안 DOM에 남는다. 닫힌 층은 그 다음 키를 가로막지 않는다. */
const covered = () => !!document.querySelector(':is([role="dialog"], [role="alertdialog"], [role="menu"]):not([data-state="closed"])');
const fields = 'input, textarea, select, [contenteditable]';

export function panelEscape(event: KeyboardEvent) {
	return event.key === 'Escape' && !event.isComposing && !event.defaultPrevented && !covered() &&
		event.target instanceof Element && !!event.target.closest('[data-library]') && !event.target.closest(fields);
}

/** 상세를 읽는 동안의 ← 는 -1, → 는 1이고 나머지는 0이다. 격자의 방향키는 타일을 옮기므로 여기서 받지 않는다. */
export function pageStep(event: KeyboardEvent) {
	const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
	if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.isComposing || event.defaultPrevented || covered()) return 0;
	const { target } = event;
	return target === document.body || target instanceof Element && target.closest('[data-library] aside') && !target.closest(fields) ? step : 0;
}
