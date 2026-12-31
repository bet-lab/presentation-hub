import { THEME_CONTRACT } from '@presentation-hub/scene-kit/core';
import type { ObjectDeck } from './annotation.client.ts';
import { refreshType } from './overlay.client.ts';

/** 캡처 한 문서에서만 테마 변수를 바꾼다. 덱 글자는 인라인으로 남겨 두고, 초안은 테마 규칙 위에만 놓는다. */
export function themePreview(doc: Document, deck: ObjectDeck, fontFailed: () => boolean) {
	let style: HTMLStyleElement | undefined;
	return (values: Readonly<Record<string, string>> | null) => {
		style?.remove();
		style = undefined;
		const frame = deck.standing()?.segment.placed.frame;
		const root = frame?.stage.querySelector<HTMLElement>(':scope > .ph-theme');
		if (!frame || !root) return;
		if (values) {
			style = doc.createElement('style');
			doc.head.append(style);
			const sheet = style.sheet;
			if (!sheet) return;
			const rule = sheet.cssRules[sheet.insertRule('.ph-stage > .ph-theme[data-theme] {}')];
			if (!(rule instanceof CSSStyleRule)) return;
			for (const name of THEME_CONTRACT) {
				const text = values[name];
				if (text !== undefined) rule.style.setProperty(name, text);
			}
		}
		if (frame.overlay.typography) refreshType(root, frame.theme, frame.overlay.typography);
		frame.sync();
		return fontFailed() || frame.missing().some(({ font }) => font !== null);
	};
}
