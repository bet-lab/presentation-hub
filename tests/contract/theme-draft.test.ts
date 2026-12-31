import { expect, it } from 'vitest';
import { THEME_CONTRACT, THEME_FONT_FAMILY_NAMES } from '../../src/scene-kit/core.ts';
import { fields, previewValues } from '../../src/slices/themes/theme-draft.client.ts';
import type { SpecFont, ThemeSpec } from '../../src/slices/themes/theme-spec.client.ts';

const font: SpecFont = { families: [], faces: [], value: { state: 'read', text: 'sans-serif' } };
const spec: ThemeSpec = {
	fonts: { heading: font, body: { ...font, value: { state: 'read', text: 'serif' } }, mono: font }, value: () => ({ state: 'read', text: '60px' })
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

it('새 원본과 같아진 입력은 지우지 않고 원본 위에 덧씌우지 않는다', () => {
	const input = { '--layout-margin-left': '60', '--font-sans': 'serif' };
	expect(previewValues(input, spec, canvas).values).toEqual({});
	expect(input).toEqual({ '--layout-margin-left': '60', '--font-sans': 'serif' });
});

it('글자는 8px부터, 본문은 가로와 세로에 16px 이상을 남긴다', () => {
	const input = { '--font-size-base': '0.0000001', '--layout-margin-left': '1219.9', '--layout-margin-top': '645' };
	expect(Object.keys(previewValues(input, spec, canvas).errors)).toHaveLength(3);
	expect(previewValues({ '--font-size-base': '8', '--layout-margin-left': '1204', '--layout-margin-top': '644' }, spec, canvas).errors).toEqual({});
});

it('원본 여백의 화면 단위는 캔버스에서 재고, 셈할 수 없으면 알리되 입력을 막지 않는다', () => {
	const input = { '--layout-margin-left': '640' };
	const withMargin = (text: string): ThemeSpec => ({ ...spec, value: () => ({ state: 'read', text }) });
	expect(previewValues(input, withMargin('50vw'), canvas).errors['--layout-margin-left']).toContain('16px');
	expect(previewValues(input, withMargin('50vh'), canvas).errors).toEqual({});
	const result = previewValues(input, withMargin('calc(1em + 20px)'), canvas);
	expect(result.values['--layout-margin-left']).toBe('640px');
	expect(result.notices['--layout-margin-left']).toContain('확인할 수 없습니다');
});

it.each([
	['calc(64px * 2)', 128], ['calc(2 * (40px + 20px))', 120], ['max(40px, 80px)', 80], ['min(1in, 20vw)', 96], ['clamp(20px, 10vw, 100px)', 100],
	['calc(40px + (20px + 20px))', 80], ['calc(120px / 3)', 40], ['calc(40px + -8px) /* 안쪽 */', 32], ['0', 0]
] as const)('원본 여백 %s은 %dpx로 풀어 남은 폭을 검사한다', (text, pixels) => {
	const source = { ...spec, value: () => ({ state: 'read', text } as const) };
	const left = (size: number) => previewValues({ '--layout-margin-left': String(size) }, source, canvas);
	expect(left(1264 - pixels)).toMatchObject({ values: { '--layout-margin-left': `${1264 - pixels}px` }, errors: {}, notices: {} });
	expect(left(1265 - pixels).errors['--layout-margin-left']).toContain('16px');
});

it.each(['calc(1em + 20px)', '10%', 'calc(40px * 2px)', 'calc(40px + 2)', 'calc(40px -8px)', 'calc(10px / 0)', 'round(up, 41px, 10px)', '12', '40px 20px', 'calc(40px', '-4px'])(
	'원본 여백 %s은 풀 수 없다고 알린다', (text) => {
		const source = { ...spec, value: () => ({ state: 'read', text } as const) };
		expect(previewValues({ '--layout-margin-left': '640' }, source, canvas).notices['--layout-margin-left']).toContain('확인할 수 없습니다');
	});

it('색의 앞뒤 공백을 무시하고 슬라이드 배경색에만 투명도를 허용하지 않는다', () => {
	const result = previewValues({ '--color-accent': ' #446688 ', '--color-slide-bg': '#00000000', '--color-text-primary': '#ffffff80' }, spec, canvas);
	expect(result.values).toEqual({ '--color-accent': '#446688', '--color-text-primary': '#ffffff80' });
	expect(result.errors['--color-slide-bg']).toContain('불투명');
	expect(previewValues({ '--color-slide-bg': ' #123456FF ' }, spec, canvas).values).toEqual({ '--color-slide-bg': '#123456FF' });
});

it('원본의 픽셀 덧셈과 뺄셈을 풀어 남은 폭 16px을 검사한다', () => {
	const source = { ...spec, value: () => ({ state: 'read', text: 'calc(100px - 40px + 20px)' } as const) };
	const left = (text: string) => previewValues({ '--layout-margin-left': text }, source, canvas);
	expect(left('1184').notices).toEqual({});
	expect(left('1184').values).toEqual({ '--layout-margin-left': '1184px' });
	expect(left('1185').errors['--layout-margin-left']).toContain('16px');
});
