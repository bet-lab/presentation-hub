import { describe, expect, it } from 'vitest';
import { LogicalCanvas } from './canvas.values.ts';
import { areaPlace, formatDraftCopy, markName, marksIn, nextNumber, objectCaption, placeCaption, removeMarkText } from './request-marks.client.ts';

// 요청 글의 번호와 자리를 정하는 순수 함수. 화면에서 고르는 일은 request-desk-pointing.test.ts 가 본다.

const region = { x: 0, y: 0, w: 1, h: 1 };
const all = Array.from({ length: 20 }, (_, i) => markName(i + 1));

describe('요청 글의 번호', () => {
	it.each([['', 1], ['① 글', 2], ['③ ①', 4], [all.join(''), null], [all.filter((n) => n !== '⑤').join(''), 5]])('%s 다음 번호는 %s 이다', (text, next) => {
		expect(nextNumber(text)).toBe(next);
	});

	it('새 번호는 글에 없고, 붙일 수 있는 동안은 늘 있다', () => {
		let text = '';
		for (let i = 0; i < 20; i++) {
			const n = nextNumber(text);
			if (n === null) throw new Error(`${i}개를 붙이고 번호가 떨어졌다`);
			expect(text).not.toContain(markName(n));
			text = i % 3 === 0 ? markName(n) + text : text + markName(n);
		}
		expect(nextNumber(text)).toBeNull();
	});

	it('글에 적힌 번호의 자리만 작은 번호부터 고른다', () => {
		const marks = [3, 1, 2].map((n) => ({ n, region }));
		expect(marksIn('③ 을 ① 처럼', marks).map(({ n }) => n)).toEqual([1, 3]);
	});
});

describe('끌어서 두른 자리', () => {
	const canvas = LogicalCanvas.parse(1280, 720);
	if (!(canvas instanceof LogicalCanvas)) throw new Error('캔버스가 아니다');

	it.each([
		[{ x: 10.6, y: 20.2 }, { x: 30.1, y: 40 }, { x: 10, y: 20, w: 21, h: 20 }],
		[{ x: 30, y: 40 }, { x: -5, y: -5 }, { x: 0, y: 0, w: 30, h: 40 }],
		[{ x: 1270, y: 700 }, { x: 2000, y: 2000 }, { x: 1270, y: 700, w: 10, h: 20 }],
		[{ x: 1300, y: 10 }, { x: 1400, y: 20 }, null]
	])('%j 에서 %j 까지는 정수로 넓혀 캔버스 안에 든다', (from, to, expected) => {
		expect(areaPlace(from, to, canvas)).toEqual(expected && { region: expected });
	});
});

describe('물체 요약과 번호 지우기', () => {
	it('차트 점은 계열 · 범주 · 값 순으로, 글은 원문을, 자료 없는 물체는 덱 자리를 함께 보인다', () => {
		expect(objectCaption({ name: '점', id: '1-2', data: { 범주: '20세대', 계열: '규칙 30', 값: '52.7' }, from: '/values/0/1' }))
			.toBe('점 1-2 · 규칙 30 · 20세대 · 52.7');
		expect(objectCaption({ name: '글', data: { text: '작은 규칙이 무늬가 되기까지' }, from: '/title' }))
			.toBe('글 · ‘작은 규칙이 무늬가 되기까지’');
		expect(objectCaption({ name: '그림', from: '/image' })).toBe('그림 · /image');
	});

	it('영역 드래그와 클릭 실패·시간 초과를 구분해 표시한다', () => {
		expect(placeCaption({ region: { x: 10, y: 20, w: 320, h: 144 } }, 'drag')).toBe('영역 · 320×144');
		expect(placeCaption({ region: { x: 10, y: 20, w: 40, h: 40 } }, 'fallback')).toBe('영역만 표시');
		expect(placeCaption({ region: { x: 10, y: 20, w: 40, h: 40 } }, 'timeout')).toBe('영역만 표시 · 시간 초과');
	});

	it('번호를 지우면 여분의 빈칸도 함께 정리한다', () => {
		expect(removeMarkText('이 제목 ①', 1)).toBe('이 제목');
		expect(removeMarkText('① 제목을 줄이고 ② 여기는 비워 줘', 2)).toBe('① 제목을 줄이고 여기는 비워 줘');
		expect(removeMarkText('① ② ①', 1)).toBe('②');
	});

	it('거절된 초안을 번호별 대상 설명과 함께 복사 글로 만든다', () => {
		const text = formatDraftCopy({
			spot: { slide: 7, segment: 'density' },
			text: '① 값을 강조해 줘',
			marks: [{ n: 1, region: { x: 10, y: 20, w: 11, h: 11 }, object: { name: '점', id: '1-2', data: { 범주: '20세대', 계열: '규칙 30', 값: '52.7' }, from: '/values/0/1' } }]
		});
		expect(text).toBe('7번 슬라이드\n- ① 점 1-2 · 규칙 30 · 20세대 · 52.7 (/values/0/1)\n\n① 값을 강조해 줘');
	});
});
