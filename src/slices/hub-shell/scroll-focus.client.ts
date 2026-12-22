// WebKit needs a tab stop to scroll a region with the keyboard. Skip it when all content fits.
export function scrollFocus(node: HTMLElement) {
	const update = () => {
		if (node.scrollHeight > node.clientHeight) node.tabIndex = 0;
		else node.removeAttribute('tabindex');
	};
	const observer = new ResizeObserver(update);
	observer.observe(node);
	update();
	return { destroy: () => observer.disconnect() };
}
