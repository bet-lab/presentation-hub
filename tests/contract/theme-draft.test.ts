import { expect, it } from 'vitest';
import { THEME_CONTRACT, THEME_FONT_FAMILY_NAMES } from '../../src/scene-kit/core.ts';
import { fields, previewValues } from '../../src/slices/themes/theme-draft.client.ts';
import type { SpecFont, ThemeSpec } from '../../src/slices/themes/theme-spec.client.ts';

const font: SpecFont = { families: [], faces: [], value: { state: 'read', text: 'sans-serif' } };
const spec: ThemeSpec = {
	fonts: { heading: font, body: font, mono: font }, value: () => ({ state: 'read', text: '60px' })
};
const canvas = { w: 1280, h: 720 };

it('초안은 계약의 변수만 다루고 원본의 글꼴 목록 밖에 있는 글꼴과 임의의 CSS를 거른다', () => {
	for (const [name, label] of fields) {
		expect(THEME_CONTRACT).toContain(name);
		if (label.endsWith('글꼴')) expect(THEME_FONT_FAMILY_NAMES).toContain(name);
	}
	const input = {
		'--font-heading': 'missing', '--font-sans': 'sans-serif', '--color-slide-bg': 'url(image)',
		'--color-accent': '#12345678', '--font-size-base': '1; color:red', '--unknown': '1'
	};
	const result = previewValues(input, spec, canvas);
	expect(result.values).toEqual({ '--font-sans': 'sans-serif', '--color-accent': '#12345678' });
	expect(Object.keys(result.errors).sort()).toEqual(['--color-slide-bg', '--font-heading', '--font-size-base']);
});

it('바깥 여백은 반대편 여백과 합쳐 캔버스 안에 남고 글자는 양수여야 한다', () => {
	const input = {
		'--layout-margin-left': '1220', '--layout-margin-top': '600', '--layout-margin-bottom': '120',
		'--font-size-base': '0', '--font-size-xl': '36.5', '--font-size-3xl': '721'
	};
	const result = previewValues(input, spec, canvas);
	expect(result.values).toEqual({ '--font-size-xl': '36.5px' });
	expect(Object.keys(result.errors)).toHaveLength(5);
	expect(previewValues(input, spec, { ...canvas, h: 800 }).values).toMatchObject({
		'--layout-margin-top': '600px', '--layout-margin-bottom': '120px', '--font-size-3xl': '721px'
	});
});
