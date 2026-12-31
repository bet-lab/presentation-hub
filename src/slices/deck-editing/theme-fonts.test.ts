import { describe, expect, it } from 'vitest';
import { nearestWeight, sameBoldWeight, themeFonts, weightLabel } from './theme-fonts.client.ts';

const face = (family: string, weight?: string) =>
	`@font-face { font-family: ${family}; ${weight ? `font-weight: ${weight};` : ''} src: url(fonts/a.woff2) format('woff2'); }\n`;
const roles = (more: string) => `.ph-theme[data-theme="day"] { ${more} }`;

describe('테마가 싣는 글꼴', () => {
	it('굵기의 범위는 그 안의 100 단위 굵기이고, 적지 않은 굵기는 400 이다', () => {
		const css = face('day__noto-sans', '100 900') + face('day__heading', '45 320') + face("'day__body'") + face('day__body', 'bold') + face('day__body', '700');
		expect(themeFonts(css, 'day').families).toEqual([
			{ name: 'noto-sans', label: 'Noto Sans', weights: [100, 200, 300, 400, 500, 600, 700, 800, 900] },
			{ name: 'heading', label: '제목 글꼴', weights: [100, 200, 300] },
			{ name: 'body', label: '본문 글꼴', weights: [400, 700] }
		]);
	});

	it('다른 테마의 가족과 기기의 글꼴은 고를 수 있는 가족이 아니다', () => {
		const css = face('night__sans', '400') + face('Pretendard', '400') + face('day__sans', '400') +
			roles('--font-sans: "day__sans", sans-serif; --font-heading: var(--font-sans); --font-mono: night__sans, monospace;');
		expect(themeFonts(css, 'day')).toEqual({
			families: [{ name: 'sans', label: 'Sans', weights: [400] }], heading: 'sans', body: 'sans', mono: null
		});
	});

	it('가족이 없는 테마는 빈 목록이고, 서로 가리키는 역할은 첫 가족이 없다', () => {
		const none = { families: [], heading: null, body: null, mono: null };
		expect(themeFonts(roles('--font-sans: sans-serif; --font-heading: serif;'), 'day')).toEqual(none);
		expect(themeFonts(roles('--font-sans: var(--font-heading); --font-heading: var(--font-sans);'), 'day')).toEqual(none);
		expect(themeFonts('', 'day')).toEqual(none);
	});
});

it('없는 굵기는 가장 가까운 굵기로 바꾸고 있는 굵기는 그대로 둔다', () => {
	const family = { name: 'body', label: '본문 글꼴', weights: [400, 600, 700] };
	expect([100, 400, 480, 520, 650, 900].map((weight) => nearestWeight(family, weight))).toEqual([400, 400, 400, 600, 600, 700]);
	expect(nearestWeight({ ...family, weights: [] }, 500)).toBe(500);
});

it('굵기는 수와 이름을 함께 적는다', () => {
	expect([100, 200, 300, 400, 500, 600, 700, 800, 900].map(weightLabel)).toEqual([
		'100 아주 얇게', '200 더 얇게', '300 얇게', '400 보통', '500 중간', '600 조금 굵게', '700 굵게', '800 더 굵게', '900 아주 굵게'
	]);
	expect(weightLabel(450)).toBe('450');
});

it.each([
	[600, ['500', '700'], true],
	[600, ['600', '700'], false],
	[400, ['500', '700'], false],
	[400, ['500'], true],
	[700, ['400 800'], false],
	[800, ['400 800'], true],
	[600, ['normal', 'bold'], true],
	[400, [], false],
	[400, ['normal', '알 수 없음'], false]
] as const)('굵기 %i에서 %j 중 bolder가 같은 굵기를 쓰거나 획만 덧그리는지 본다', (weight, faces, blocked) => {
	expect(sameBoldWeight(weight, faces)).toBe(blocked);
});
