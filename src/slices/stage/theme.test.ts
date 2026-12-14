import { describe, expect, it } from 'vitest';
import { fontFaceKey } from './theme.client.ts';

// 테마 CSS 의 @font-face 와 문서의 FontFace 를 서술자로 짝짓는 열쇠. 엔진마다 서술자를 적는 꼴이 조금 다르다.

const face = (o: Partial<Record<'family' | 'style' | 'weight' | 'stretch' | 'unicodeRange', string>> = {}) => ({
	family: 'default__pretendard',
	style: 'normal',
	weight: '400',
	stretch: 'normal',
	unicodeRange: 'U+0-10FFFF',
	...o
});

describe('fontFaceKey', () => {
	it('글자 범위의 16진수 대소문자는 가리지 않는다 — WebKit 은 만든 FontFace 의 범위를 소문자로, CSS 의 것은 대문자로 적는다', () => {
		expect(fontFaceKey(face({ unicodeRange: 'U+0-10ffff' }))).toBe(fontFaceKey(face()));
		expect(fontFaceKey(face({ unicodeRange: 'u+ac00-d7a3, U+0041' }))).toBe(fontFaceKey(face({ unicodeRange: 'U+AC00-D7A3, U+0041' })));
	});

	it('가족 이름의 따옴표는 떼고 본다', () => {
		expect(fontFaceKey(face({ family: '"default__pretendard"' }))).toBe(fontFaceKey(face()));
	});

	it('굵기·모양·폭·범위가 다르면 다른 열쇠다', () => {
		const base = fontFaceKey(face());
		expect(fontFaceKey(face({ weight: '700' }))).not.toBe(base);
		expect(fontFaceKey(face({ style: 'italic' }))).not.toBe(base);
		expect(fontFaceKey(face({ stretch: 'condensed' }))).not.toBe(base);
		expect(fontFaceKey(face({ unicodeRange: 'U+AC00-D7A3' }))).not.toBe(base);
		expect(fontFaceKey(face({ family: 'brand__pretendard' }))).not.toBe(base);
	});
});
