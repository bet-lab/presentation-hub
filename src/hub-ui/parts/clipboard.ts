/** 단추로 글을 담고, 클립보드가 바뀌었음을 창에 알린다. 허브 틀이 다른 탭에도 전한다. 담지 못하면 던진다 */
export async function writeClipboard(text: string): Promise<void> {
	await navigator.clipboard.writeText(text);
	window.dispatchEvent(new Event('hub-clipboard'));
}
