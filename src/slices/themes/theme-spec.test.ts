/** 테마의 글꼴 굵기와 값을 읽어 적는 규칙. 브라우저가 계산하는 값은 tests/e2e/theme-detail.spec.ts 에서 실제 렌더링과 대조한다. */
import { expect, it } from 'vitest';
import { alignText, drawnText, drawnWeight, faceWeight, facesText, fontName, hexColor, isFixed, leadingText, specText } from './theme-spec.client.ts';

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
	const face = (low: number, high: number) => ({ family: 'a', file: 'a.woff2', weight: { low, high } });
	const read = { state: 'read', text: 'a' } as const;
	expect(facesText({ value: read, families: [], faces: [face(100, 900)] })).toBe('100–900');
	expect(facesText({ value: read, families: [], faces: [face(400, 400), face(400, 400), face(700, 700)] })).toBe('400, 700');
	expect(facesText({ value: read, families: [], faces: [] })).toBe('기기에 따라 다름');
	expect(facesText({ value: { state: 'missing' }, families: [], faces: [] })).toBe('–');
});

it('글꼴 파일의 굵기는 이름·범위·계산식을 수로 읽고, 읽지 못한 선언은 NaN 대신 그 글을 적는다', () => {
	const weigh = (part: string) => part === 'calc(600 + 100)' ? 700 : part === 'calc(400)' ? 400 : null;
	expect(['', 'normal', 'bold', '500', '400 700', '700 400', 'calc(600 + 100)', 'calc(400)  bold'].map((text) => faceWeight(text, weigh)))
		.toEqual([[400, 400], [400, 400], [700, 700], [500, 500], [400, 700], [400, 700], [700, 700], [400, 700]].map(([low, high]) => ({ low, high })));
	for (const text of ['auto', 'calc(1 / 0)', 'calc(600 + sign(1em))', '400 auto', '400 500 700']) {
		const weight = faceWeight(text, weigh);
		expect(weight).toEqual({ unread: text });
		const shown = `읽을 수 없는 값 (${text})`;
		expect(facesText({ value: { state: 'read', text: 'a' }, families: [], faces: [{ family: 'a', file: 'a.woff2', weight }] })).toBe(shown);
		expect(drawnText(drawnWeight([{ low: 400, high: 400 }, weight], 400))).toBe(shown);
	}
});

it('쓰는 자리의 글자 크기·글꼴·화면·컨테이너를 따르는 단위는 식 안에 있어도 고정된 값으로 치지 않는다', () => {
	const units = ['em', 'ex', 'cap', 'ch', 'ic', 'lh', 'rem', 'rex', 'rcap', 'rch', 'ric', 'rlh', '%', 'vw', 'svh', 'dvmin', 'cqw', 'cqi', 'cqmax'];
	for (const unit of units) {
		for (const text of [`2${unit}`, `.5${unit.toUpperCase()}`, `calc(10px + 2${unit})`, `clamp(20px, calc(1${unit} * 2), 35px)`]) {
			expect(isFixed(text), text).toBe(false);
		}
	}
	for (const text of ['24px', '0', '-1.5px', '1e2px', '12PT', 'calc(10px + 13px)', 'clamp(20px, max(3px, 24px), 35px)', '1.45', '10px /* 2em */']) {
		expect(isFixed(text), text).toBe(true);
	}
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
