import { describe, expect, it } from 'vitest';
import { patchType, pickFont, roleFont, scaleStep } from './deck-type.client.ts';
import type { ThemeFonts } from './theme-fonts.client.ts';

const pretendard = { name: 'pretendard', label: 'Pretendard', weights: [400, 700] };
const thin = { name: 'thin', label: 'Thin', weights: [100, 300] };
const fonts: ThemeFonts = { families: [pretendard, thin], heading: 'pretendard', body: 'thin', mono: null };

describe('덱 전체 글자', () => {
	it('바꾼 값만 얹고, 테마의 값으로 돌아간 것은 지운다. 남은 값이 없으면 null이다', () => {
		expect(patchType(undefined, { scale: 1.05 })).toEqual({ scale: 1.05 });
		expect(patchType({ scale: 1.05, body: { weight: 400 } }, { title: { font: 'thin' } }))
			.toEqual({ scale: 1.05, title: { font: 'thin' }, body: { weight: 400 } });
		expect(patchType({ title: { font: 'thin', weight: 300 } }, { title: { font: null } })).toEqual({ title: { weight: 300 } });
		expect(patchType({ title: { font: 'thin' }, scale: 1.2 }, { title: { font: null } })).toEqual({ scale: 1.2 });
		expect(patchType({ scale: 1.05 }, { scale: 1 })).toBeNull();
		expect(patchType({ title: { weight: 300 } }, { title: { weight: null } })).toBeNull();
	});

	it('크기는 5%씩 70–150%에서 움직이고, 파일에 적은 다른 수에서는 가까운 5% 자리로 간다', () => {
		expect([scaleStep(1, 1), scaleStep(1, -1), scaleStep(1.12, 1), scaleStep(1.12, -1)]).toEqual([1.05, 0.95, 1.15, 1.1]);
		expect([scaleStep(1.5, 1), scaleStep(0.7, -1)]).toEqual([null, null]);
		expect([scaleStep(1.8, -1), scaleStep(0.5, 1), scaleStep(1.8, 1), scaleStep(0.5, -1)]).toEqual([1.5, 0.7, null, null]);
	});

	it('글꼴을 바꾸면 적어 둔 굵기를 그 글꼴의 가장 가까운 굵기로 함께 바꾼다', () => {
		expect(pickFont(fonts, 'title', { weight: 700 }, 'thin')).toEqual({ font: 'thin', weight: 300 });
		expect(pickFont(fonts, 'title', { weight: 400 }, 'pretendard')).toEqual({ font: 'pretendard', weight: 400 });
		expect(pickFont(fonts, 'title', undefined, 'thin')).toEqual({ font: 'thin' });
		// 테마 글꼴로 돌아가면 그 역할의 글꼴에서 찾는다
		expect(pickFont(fonts, 'body', { font: 'pretendard', weight: 700 }, null)).toEqual({ font: null, weight: 300 });
		expect(pickFont({ ...fonts, body: null }, 'body', { font: 'pretendard', weight: 700 }, null)).toEqual({ font: null });
	});

	it('역할로 적은 글꼴은 그 역할의 가족이고, 테마에 없는 가족은 없다고 알린다', () => {
		expect(roleFont(fonts, 'title', undefined)).toEqual({ value: null, family: pretendard, missing: false });
		expect(roleFont(fonts, 'title', 'sans')).toEqual({ value: 'thin', family: thin, missing: false });
		expect(roleFont(fonts, 'body', 'mono')).toEqual({ value: 'mono', family: null, missing: false });
		expect(roleFont(fonts, 'body', 'gone')).toEqual({ value: 'gone', family: thin, missing: true });
	});
});
