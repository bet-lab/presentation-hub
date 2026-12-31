/** 좁은 비교 화면에서 입력 칸과 남기기가 하단 막대나 화면 키보드에 가리는 만큼만 올린다. */
export function revealEntry(input: HTMLTextAreaElement, source: 'mark' | 'input') {
	if (source === 'input' && document.activeElement !== input) return;
	const root = input.closest('[data-changes]');
	const footer = root?.querySelector('[data-review-footer]')?.getBoundingClientRect();
	if (!root || !input.form || !footer?.height) return;
	const windowPart = window.visualViewport;
	const bottom = Math.min(footer.top, windowPart ? windowPart.height + windowPart.offsetTop : window.innerHeight);
	const form = input.form.getBoundingClientRect();
	const distance = Math.ceil(form.bottom + 8 - bottom);
	// 다른 곳으로 스크롤한 뒤 늦게 온 선택이나 화면 확대는 따라가지 않는다.
	if (distance <= 0 || form.top >= window.innerHeight || form.top < 0 || (windowPart && windowPart.scale > 1)) return;
	if (source === 'mark') {
		const picture = root.querySelector('[data-point-picture]')?.getBoundingClientRect();
		const bar = root.querySelector('[data-changes-bar]');
		const top = Math.max(windowPart?.offsetTop ?? 0, bar ? parseFloat(getComputedStyle(bar).top) || 0 : 0);
		// 여러 메모가 쌓여 그림과 입력 칸이 함께 안 들어갈 때는 직접 글을 누를 때까지 그림을 지킨다.
		if (!picture || picture.top >= bottom || picture.top - distance < top) return;
	}
	window.scrollBy({ top: distance, behavior: 'instant' });
}
