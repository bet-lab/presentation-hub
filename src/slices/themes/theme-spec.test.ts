/** 테마의 글꼴 굵기와 값을 읽어 적는 규칙. 브라우저가 계산하는 값은 tests/e2e/theme-detail.spec.ts 에서 실제 렌더링과 대조한다. */
import { expect, it } from 'vitest';
import { alignText, drawnText, drawnWeight, facesText, fontName, hexColor, leadingText, specText } from './theme-spec.client.ts';

const faces = (...weights: number[]) => weights.map((weight) => ({ low: weight, high: weight }));

it('기본 테마처럼 400·600·700만 있으면 500은 400 파일로, 300과 800은 가까운 파일로 대신한다', () => {
	const supplied = faces(400, 600, 700);
	expect([300, 400, 500, 600, 700, 800].map((asked) => drawnText(drawnWeight(supplied, asked)))).toEqual([
		'400 파일로 대신', '400 파일', '400 파일로 대신', '600 파일', '700 파일', '700 파일로 대신'
	]);
});

it('600 이상을 요청했는데 600보다 가는 파일뿐이면 덧그린 굵은 글씨라고 적는다', () => {
	expect(drawnWeight(faces(500), 700)).toEqual({ from: 'thickened', weight: 500 });
	expect(drawnText(drawnWeight(faces(300), 600))).toBe('300 파일을 굵게');
	expect(drawnWeight(faces(600), 800)).toEqual({ from: 'nearest', weight: 600 });
	expect(drawnWeight(faces(700), 300)).toEqual({ from: 'nearest', weight: 700 });
});

it('400과 500은 서로를 먼저 찾고 그 밖의 굵기는 정해진 쪽부터 찾는다', () => {
	expect(drawnWeight(faces(300, 500, 700), 400)).toEqual({ from: 'nearest', weight: 500 });
	expect(drawnWeight(faces(300, 600), 500)).toEqual({ from: 'nearest', weight: 300 });
	expect(drawnWeight(faces(200, 400), 300)).toEqual({ from: 'nearest', weight: 200 });
	expect(drawnWeight(faces(500, 800), 600)).toEqual({ from: 'nearest', weight: 800 });
});

it('한 파일이 굵기 범위를 담으면 그 안의 요청을 그대로 그리고, 테마에 파일이 없으면 기기 글꼴에 맡긴다', () => {
	expect(drawnWeight([{ low: 100, high: 900 }], 550)).toEqual({ from: 'file', weight: 550 });
	expect(drawnText(drawnWeight([], 700))).toBe('기기 글꼴에 따라 다름');
	const face = (low: number, high: number) => ({ family: 'a', file: 'a.woff2', low, high });
	const read = { state: 'read', text: 'a' } as const;
	expect(facesText({ value: read, families: [], faces: [face(100, 900)] })).toBe('100–900');
	expect(facesText({ value: read, families: [], faces: [face(400, 400), face(400, 400), face(700, 700)] })).toBe('400, 700');
	expect(facesText({ value: read, families: [], faces: [] })).toBe('기기에 따라 다름');
	expect(facesText({ value: { state: 'missing' }, families: [], faces: [] })).toBe('–');
});

it('글꼴 이름은 파일 이름에서 굵기를 떼고, 파일마다 이름이 다르면 모두 적는다', () => {
	expect(fontName(['Pretendard-Regular.subset.woff2', 'Pretendard-SemiBold.subset.woff2'])).toBe('Pretendard');
	expect(fontName(['Paperlogy-4Regular.woff2'])).toBe('Paperlogy');
	expect(fontName(['Inter-Variable.woff2'])).toBe('Inter');
	expect(fontName(['IBMPlexSans-Bold.woff2', 'IBMPlexSansKR-Bold.woff2', 'IBMPlexSans-Regular.woff2'])).toBe('IBMPlexSans, IBMPlexSansKR');
	expect(fontName([])).toBe('');
});

it('색은 여섯 자리로, 비치는 색은 여덟 자리로 적고 rgb로 계산되지 않는 색은 그대로 둔다', () => {
	expect(hexColor('rgb(0, 114, 178)')).toBe('#0072b2');
	expect(hexColor('rgba(0, 0, 0, 0.5)')).toBe('#00000080');
	expect(hexColor('oklch(0.5 0.1 200)')).toBe('oklch(0.5 0.1 200)');
});

it('없는 값과 읽을 수 없는 값은 다른 값으로 바꾸지 않고 상태를 적는다', () => {
	expect(specText({ state: 'missing' })).toBe('정하지 않음');
	expect(specText({ state: 'invalid', text: '12앱' })).toBe('읽을 수 없는 값 (12앱)');
	expect(alignText({ state: 'read', text: 'center' })).toBe('가운데');
	expect(alignText({ state: 'missing' })).toBe('정하지 않음');
	const size = { state: 'read', text: '28px' } as const;
	expect(leadingText({ state: 'read', text: '1.45' }, size)).toBe('1.45 (40.6px)');
	expect(leadingText({ state: 'read', text: '40px' }, size)).toBe('40px');
	expect(leadingText({ state: 'read', text: '1.45' }, { state: 'missing' })).toBe('1.45');
});
