import { describe, expect, it } from 'vitest';
import { LogicalCanvas } from './canvas.values.ts';
import { areaPlace, markName, marksIn, nextNumber } from './request-marks.client.ts';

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
