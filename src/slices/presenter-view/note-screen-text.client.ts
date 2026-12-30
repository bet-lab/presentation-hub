import { element } from './parts.client.ts';

/** 화면 글의 강조를 전체 원문에서 찾고, 표시할 범위의 글만 텍스트로 붙인다. */
export function appendScreenText(host: HTMLElement, text: string, start = 0, end = text.length): void {
	const doc = host.ownerDocument;
	function append(from: number, to: number, bold = false) {
		const visible = text.slice(Math.max(from, start), Math.min(to, end));
		if (visible) host.append(bold ? element(doc, 'strong', '', visible) : visible);
	}
	let cursor = 0;
	for (const match of text.matchAll(/\*\*([^*\r\n]+)\*\*/gu)) {
		append(cursor, match.index);
		cursor = match.index + match[0].length;
		append(match.index + 2, cursor - 2, true);
	}
	append(cursor, text.length);
}
