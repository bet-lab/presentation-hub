/**
 * 화면을 돌리거나 안내가 끼어들어 창의 배치가 바뀌어도 초점이 있는 것을 계속 보인다.
 * 사용자가 굴려 보내 이미 보이지 않던 것은 되돌리지 않는다. 초점이 있던 것이 숨었으면 `next`가 초점을 받는다.
 */
export function keepFocus(panel: HTMLElement, parts: readonly HTMLElement[], next: () => HTMLElement | null | undefined): () => void {
	/** 창 안에서 마지막으로 초점을 받은 것 */
	let held: Element | null = null;
	/** 배치가 바뀌기 직전까지 보였나. 브라우저는 한 프레임에서 크기를 먼저, 보이는지를 나중에 알린다 */
	let seen = true;
	const sight = new IntersectionObserver((entries) => {
		const last = entries.at(-1);
		if (last?.target === held) seen = last.isIntersecting;
	});
	const hold = () => {
		const at = document.activeElement;
		if (!at || at === held || !panel.contains(at)) return;
		held = at;
		seen = true;
		sight.disconnect();
		sight.observe(at);
	};
	const size = new ResizeObserver(() => {
		const at = document.activeElement;
		if (held && !held.checkVisibility() && (at === held || at === document.body)) next()?.focus();
		else if (at === held && seen) held?.scrollIntoView({ block: 'nearest' });
	});
	hold();
	panel.addEventListener('focusin', hold);
	for (const part of [panel, ...parts]) size.observe(part);
	return () => {
		panel.removeEventListener('focusin', hold);
		size.disconnect();
		sight.disconnect();
	};
}
