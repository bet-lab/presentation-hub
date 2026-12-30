/** 단추로 글을 담고, 클립보드가 바뀌었음을 담기 시작하고 마친 시각(ms)과 함께 창에 알린다. 허브 틀이 다른 탭에도 전한다. 담지 못하면 던진다 */
export async function writeClipboard(text: string): Promise<void> {
	const from = Date.now();
	await navigator.clipboard.writeText(text);
	window.dispatchEvent(new CustomEvent('hub-clipboard', { detail: { from, to: Date.now() } }));
}
