// @vitest-environment jsdom
// 편집기가 읽는 글꼴 목록이 실제 테마의 CSS 와 맞는지 본다.
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { themeFonts } from '../../src/slices/deck-editing/theme-fonts.client.ts';

const all = [100, 200, 300, 400, 500, 600, 700, 800, 900];

it('실제 테마의 CSS 에서 가족과 굵기, 세 역할의 첫 가족을 읽는다', () => {
	expect(themeFonts(readFileSync('src/themes/default/theme.css', 'utf8'), 'default')).toEqual({
		families: [{ name: 'pretendard', label: 'Pretendard', weights: [300, 400, 600, 700] }],
		heading: 'pretendard', body: 'pretendard', mono: null
	});
	expect(themeFonts(readFileSync('examples/content/themes/night-field/theme.css', 'utf8'), 'night-field')).toEqual({
		families: [{ name: 'body', label: '본문 글꼴', weights: [400] }, { name: 'heading', label: '제목 글꼴', weights: [300] }],
		heading: 'heading', body: 'body', mono: null
	});
	// 가변 글꼴이라 굵기를 45 920 으로 적은 테마
	expect(themeFonts(readFileSync('tests/fixtures/content/themes/with-font/theme.css', 'utf8'), 'with-font').families)
		.toEqual([{ name: 'pretendard', label: 'Pretendard', weights: all }]);
});
